// 摩友报名名单 + 履约记录数据层（云端版）。
// - ride_joiners 表：每个报名者一行（owner_id = 报名者），所有人可读，报名者写自己的行。
// - departed 表：每场活动出发结算一行（outcomes JSONB），所有人可读。
// 读写模型：页面加载时 await load()/loadDeparted() 拉云端填缓存；同步 listJoiners/recordsOf
// 从缓存读取用于渲染；报名/结算写操作同步更新缓存 + 异步持久化云端。

const { cloud, cloudReady, isDemo } = require('./cloud');
const { createTableAccess } = require('./workbuddy-data-access');
const avatarUtil = require('./avatar-util');

const JOINERS_COLS = ['id', 'ride_id', 'owner_id', 'user_name', 'avatar_url', 'ride_title', 'ride_date', 'created_at'];
// 列表场景用的窄列：不含 avatar_url（每行 5~6KB 的 base64 头像，25 行就 134KB）。
// 卡片头像改从 user_profiles 取（一次拉全部用户、可复用），这里只留关系与人数信息。
const JOINERS_LIGHT_COLS = ['id', 'ride_id', 'owner_id', 'user_name', 'ride_title', 'ride_date', 'created_at'];
const DEPARTED_COLS = ['id', 'ride_id', 'ride_title', 'ride_date', 'outcomes', 'created_at'];

// 预置示例摩友：仅演示模式（本地）用于展示；云端模式不注入假用户。
const DEMO_RIDERS = [
    { id: 'demo_rider_zhang', name: '川崎小张' },
    { id: 'demo_rider_jie', name: '追风阿杰' },
    { id: 'demo_rider_li', name: '夜骑老李' },
];
const SAMPLE_HISTORY = [
    { id: 'h1', title: '滨海公路巡航', date: '2026-10-18', role: '参加者', status: 'attended' },
    { id: 'h2', title: '山顶日出追风', date: '2026-09-27', role: '参加者', status: 'attended' },
    { id: 'h3', title: '秋日环城骑行', date: '2026-08-16', role: '发起人', status: 'attended' },
    { id: 'h4', title: '雨夜山路', date: '2026-07-05', role: '参加者', status: 'absent' },
];

// 活动的极小投影（id / 发起人 / 状态）：只给「履约记录标身份」和「区分已取消」用。
// 不查标题、时间、头像等任何宽字段，几十行也就几百字节。
const ridesMetaAccess = cloudReady ? createTableAccess(cloud, {
    table: 'rides',
    columns: ['id', 'owner_id', 'status'],
    fromRow(row) {
        return {
            id: String(row.id),
            ownerId: row.owner_id ? String(row.owner_id) : '',
            status: row.status || '',
        };
    },
}) : null;

const joinersAccess = cloudReady ? createTableAccess(cloud, {
    table: 'ride_joiners',
    columns: JOINERS_COLS,
    toRow(p) {
        const row = {};
        if (p.rideId !== undefined) row.ride_id = String(p.rideId);
        if (p.userName !== undefined) row.user_name = String(p.userName || '');
        // 头像快照同样只存可跨设备显示的地址，临时路径写进名单会让其他成员看到裂图
        if (p.avatarUrl !== undefined) row.avatar_url = avatarUtil.normalizeImageUrl(p.avatarUrl);
        if (p.rideTitle !== undefined) row.ride_title = String(p.rideTitle || '');
        if (p.rideDate !== undefined) row.ride_date = String(p.rideDate || '');
        return row;
    },
    fromRow(row) {
        return {
            id: row.id,
            rideId: String(row.ride_id),
            userId: row.owner_id ? String(row.owner_id) : '',
            name: row.user_name || '摩友',
            avatarUrl: avatarUtil.normalizeImageUrl(row.avatar_url),
            rideTitle: row.ride_title || '',
            rideDate: row.ride_date || '',
            joinedAt: row.created_at || '',
        };
    },
}) : null;

const departedAccess = cloudReady ? createTableAccess(cloud, {
    table: 'departed',
    columns: DEPARTED_COLS,
    toRow(p) {
        const row = {};
        if (p.rideId !== undefined) row.ride_id = String(p.rideId);
        if (p.rideTitle !== undefined) row.ride_title = String(p.rideTitle || '');
        if (p.rideDate !== undefined) row.ride_date = String(p.rideDate || '');
        if (p.outcomes !== undefined) row.outcomes = JSON.stringify(p.outcomes || {});
        return row;
    },
    fromRow(row) {
        let outcomes = {};
        try { outcomes = typeof row.outcomes === 'string' ? JSON.parse(row.outcomes) : (row.outcomes || {}); } catch (e) { outcomes = {}; }
        return {
            id: row.id,
            rideId: String(row.ride_id),
            rideTitle: row.ride_title || '',
            rideDate: row.ride_date || '',
            outcomes,
        };
    },
}) : null;

// 缓存：joiners[rideId] = [ 报名者 ]; departed[rideId] = 结算条目; departedLoaded 标记
const joinerCache = {};
const departedCache = {};
let departedLoaded = false;

// 活动元信息缓存（rideId -> { status, ownerId }），由 ride-store 拉列表时回填。
// 两个用途：
// 1. 履约统计要能区分「已取消」——取消的活动既不算待参加、也不产生违约，
//    而名单/结算表本身都不带状态；
// 2. 活动记录里要标出「发起人」还是「参加者」——名单只记报名者，不知道谁是发起人。
const rideMetaCache = {};

function setRideMeta(rides) {
    (Array.isArray(rides) ? rides : []).forEach(ride => {
        if (!ride || !ride.id) return;
        rideMetaCache[String(ride.id)] = {
            status: ride.status || '',
            ownerId: ride.ownerId ? String(ride.ownerId) : '',
        };
    });
}

// 拉活动元信息（id / 发起人 / 状态）填进缓存。
// 资料页、履约明细页不经过活动列表，必须单独拉一次，
// 否则记录里所有人都显示「参加者」、已取消的活动也被算成待参加。
async function loadRideMeta() {
    if (!ridesMetaAccess) return;
    const result = await ridesMetaAccess.list();
    if (result.error || !Array.isArray(result.data)) return;
    setRideMeta(result.data);
}

function rideMetaOf(rideId) {
    return rideMetaCache[String(rideId)] || null;
}

function rideStatusOf(rideId) {
    const meta = rideMetaOf(rideId);
    return meta ? meta.status : '';
}

// 某人在某场活动里的身份：owner_id 与本人一致即发起人，否则参加者。
function roleOf(rideId, userId) {
    const meta = rideMetaOf(rideId);
    const me = String(userId || '');
    return meta && meta.ownerId && me && meta.ownerId === me ? '发起人' : '参加者';
}

// 从云端加载全部报名名单到缓存（数据量小，拉全表后本地分组）。
async function load() {
    if (!joinersAccess) return;
    const result = await joinersAccess.list();
    if (result.error || !Array.isArray(result.data)) return;
    Object.keys(joinerCache).forEach(k => delete joinerCache[k]);
    result.data.forEach(r => {
        const key = String(r.rideId);
        if (!joinerCache[key]) joinerCache[key] = [];
        if (!joinerCache[key].some(u => String(u.id) === String(r.id))) joinerCache[key].push(r);
    });
}

// 列表页轻量版：只拉关系字段，不拉头像快照。发现页/我的页只需知道「谁报了哪场」，
// 头像统一由 user_profiles 提供，一次拉全部用户可复用，比每条报名记录各存一份 base64 省得多。
async function loadLight() {
    if (!joinersAccess) return;
    const result = await joinersAccess.listSelect(JOINERS_LIGHT_COLS);
    if (result.error || !Array.isArray(result.data)) return;
    Object.keys(joinerCache).forEach(k => delete joinerCache[k]);
    result.data.forEach(r => {
        const key = String(r.rideId);
        if (!joinerCache[key]) joinerCache[key] = [];
        if (!joinerCache[key].some(u => String(u.id) === String(r.id))) joinerCache[key].push(r);
    });
}

// 只刷「本场活动」的报名名单：详情页打开时不必把全部活动的报名记录都拉一遍。
// 只替换该活动的缓存键，其它活动已缓存的名单保持不动（不像 load() 那样整体清空）。
async function loadForRide(rideId) {
    const key = String(rideId || '');
    if (!key || !joinersAccess) return;
    const result = await joinersAccess.listWhere('ride_id', key);
    if (result.error || !Array.isArray(result.data)) return;
    joinerCache[key] = result.data;
}

// 名单缓存里是否已经有这场活动的记录。
// 详情页改单条查询后不再预拉全表名单，用于判断「人数该按名单算还是按 join_count 字段」。
function hasRoster(rideId) {
    const key = String(rideId || '');
    return Object.prototype.hasOwnProperty.call(joinerCache, key) && Array.isArray(joinerCache[key]);
}

// 从云端加载全部出发结算到缓存。
async function loadDeparted() {
    if (!departedAccess) return;
    const result = await departedAccess.list();
    if (result.error || !Array.isArray(result.data)) return;
    Object.keys(departedCache).forEach(k => delete departedCache[k]);
    result.data.forEach(r => { departedCache[String(r.rideId)] = r; });
    departedLoaded = true;
}

// 报名：先把当前用户写进本地名单即时反馈，再异步落库 ride_joiners。
// 返回 Promise：落库成功 resolve(true)；失败/异常时回滚刚加进缓存的那行并 resolve(false)，
// 调用方据此决定是否报成功，避免"本地显示已报名、云端没写"在弱网下被误判成功。
function addJoiner(rideId, ride, user) {
    if (!rideId || !user || !user.id) return Promise.resolve(true);
    const key = String(rideId);
    const list = Array.isArray(joinerCache[key]) ? joinerCache[key] : [];
    const uid = String(user.id);
    // 去重口径必须与 listJoiners 一致：云端 fromRow 的记录 id 是数据库自增 id，
    // 真正的用户标识在 userId（owner_id）。只比 item.id 会漏判 → 重复报名产生重复记录、
    // 人数虚高（影响满员判断与签到汇总）。本地新加的行 id 可能为空，故两种字段都比对。
    if (list.some(item => String(item.userId || item.id) === uid)) return Promise.resolve(true);
    const row = {
        rideId: key,
        userId: uid,
        name: user.name || '摩友',
        avatarUrl: user.avatarUrl || '',
        rideTitle: ride && ride.title ? ride.title : '',
        rideDate: ride && ride.rideDate ? ride.rideDate : '',
        joinedAt: new Date().toISOString(),
    };
    joinerCache[key] = list.concat([row]);
    // demo 模式无云端访问对象：只更新本地缓存即可，视为成功。
    if (!joinersAccess) return Promise.resolve(true);
    return joinersAccess.create({
        rideId: key,
        userName: row.name,
        avatarUrl: row.avatarUrl,
        rideTitle: row.rideTitle,
        rideDate: row.rideDate,
    }).then(result => {
        if (result && result.error) {
            joinerCache[key] = list; // 落库失败：回滚本地显示，避免"假报名"残留
            return false;
        }
        return true;
    }).catch(() => {
        joinerCache[key] = list; // 网络异常：同样回滚
        return false;
    });
}

function listJoiners(rideId, currentUserId, maxRiders) {
    const key = String(rideId);
    const real = (joinerCache[key] || []).slice();
    const seen = {};
    real.forEach(u => { seen[String(u.userId || u.id)] = true; });
    const cur = currentUserId ? String(currentUserId) : '';
    const max = Number(maxRiders);
    const capacity = Number.isFinite(max) && max > 0 ? Math.max(0, max - real.length) : DEMO_RIDERS.length;
    // 云端模式不注入演示摩友；演示模式才补充，避免跨设备看到假数据。
    const demos = isDemo
        ? DEMO_RIDERS.filter(u => !seen[u.id] && u.id !== cur)
            .slice(0, capacity)
            .map(u => ({ id: u.id, userId: u.id, name: u.name, avatarUrl: '', joinedAt: '', rideTitle: '', rideDate: '', demo: true }))
        : [];
    return real.map(u => Object.assign({}, u, { id: u.userId || u.id })).concat(demos);
}

function countFor(rideId, maxRiders) {
    return listJoiners(rideId, '', maxRiders).length;
}

function settleDeparture(rideId, checkinList, ride) {
    if (!rideId) return false;
    const key = String(rideId);
    if (departedCache[key]) return false;
    const outcomes = {};
    (Array.isArray(checkinList) ? checkinList : []).forEach(u => {
        if (!u || !u.id) return;
        outcomes[String(u.id)] = {
            status: u.checkStatus === 'arrived' ? 'attended' : 'absent',
            name: u.name || '摩友',
        };
    });
    const entry = {
        rideId: key,
        rideTitle: ride && ride.title ? ride.title : '溜车活动',
        rideDate: ride && ride.rideDate ? ride.rideDate : '',
        outcomes,
    };
    departedCache[key] = entry;
    if (departedAccess) departedAccess.create(entry);
    return true;
}

function outcomeOf(rideId, userId) {
    if (!rideId || !userId) return null;
    const entry = departedCache[String(rideId)];
    const rec = entry && entry.outcomes ? entry.outcomes[String(userId)] : null;
    return rec && rec.status ? rec.status : null;
}

function recordsOf(userId) {
    const key = String(userId || '');
    const history = isDemo ? SAMPLE_HISTORY.map(h => Object.assign({}, h)) : [];

    if (key) {
        const departed = departedCache;
        const seen = {};
        Object.keys(joinerCache).forEach(rideId => {
            const list = joinerCache[rideId] || [];
            list.forEach(u => {
                if (String(u.userId || u.id) !== key) return;
                const date = u.rideDate || '';
                const settled = outcomeOf(rideId, key);
                // 只有真正完成出发结算的记录才计入履约率。
                // 未结算（含日期已过但尚未出发/结算未同步）一律不计 attended，
                // 避免"未更新状态"下把未结算活动误算成已参加、虚增履约率。
                // 已取消的活动单列 cancelled：既不算「待参加」（用户不用再等），
                // 也不进违约分母（取消时已承诺不计违约）。
                const rideStatus = rideStatusOf(rideId);
                const status = rideStatus === 'cancelled' ? 'cancelled' : (settled || 'upcoming');
                history.push({
                    id: 'join_' + rideId,
                    title: u.rideTitle || (departed[rideId] && departed[rideId].rideTitle) || '溜车活动',
                    date, role: roleOf(rideId, key), status, rideId: String(rideId), settled: !!settled,
                });
                seen[rideId] = true;
            });
        });
        Object.keys(departed).forEach(rideId => {
            if (seen[rideId]) return;
            const entry = departed[rideId];
            const rec = entry && entry.outcomes ? entry.outcomes[key] : null;
            if (!rec || !rec.status) return;
            history.push({
                id: 'join_' + rideId,
                title: entry.rideTitle || '溜车活动',
                date: entry.rideDate || '',
                role: roleOf(rideId, key), status: rec.status, rideId: String(rideId), settled: true,
            });
        });
    }

    history.sort((a, b) => String(b.date).localeCompare(String(a.date)));
    const attended = history.filter(h => h.status === 'attended').length;
    const absent = history.filter(h => h.status === 'absent').length;
    const upcoming = history.filter(h => h.status === 'upcoming').length;
    const settledCount = attended + absent;
    const rate = settledCount > 0 ? Math.round((attended / settledCount) * 100) : 100;
    return {
        stats: { total: history.length, attended, absent, upcoming, rate, breachRate: 100 - rate },
        history,
    };
}

module.exports = {
    load,
    loadLight,
    loadForRide,
    hasRoster,
    loadDeparted,
    setRideMeta,
    loadRideMeta,
    rideStatusOf,
    roleOf,
    addJoiner,
    listJoiners,
    countFor,
    settleDeparture,
    outcomeOf,
    recordsOf,
};
