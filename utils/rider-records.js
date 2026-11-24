// 摩友报名名单 + 履约记录数据层（云端版）。
// - ride_joiners 表：每个报名者一行（owner_id = 报名者），所有人可读，报名者写自己的行。
// - departed 表：每场活动出发结算一行（outcomes JSONB），所有人可读。
// 读写模型：页面加载时 await load()/loadDeparted() 拉云端填缓存；同步 listJoiners/recordsOf
// 从缓存读取用于渲染；报名/结算写操作同步更新缓存 + 异步持久化云端。

const { cloud, cloudReady, isDemo } = require('./cloud');
const { createTableAccess } = require('./workbuddy-data-access');

const JOINERS_COLS = ['id', 'ride_id', 'owner_id', 'user_name', 'avatar_url', 'ride_title', 'ride_date', 'created_at'];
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

const joinersAccess = cloudReady ? createTableAccess(cloud, {
    table: 'ride_joiners',
    columns: JOINERS_COLS,
    toRow(p) {
        const row = {};
        if (p.rideId !== undefined) row.ride_id = String(p.rideId);
        if (p.userName !== undefined) row.user_name = String(p.userName || '');
        if (p.avatarUrl !== undefined) row.avatar_url = String(p.avatarUrl || '');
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
            avatarUrl: row.avatar_url || '',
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

// 从云端加载全部出发结算到缓存。
async function loadDeparted() {
    if (!departedAccess) return;
    const result = await departedAccess.list();
    if (result.error || !Array.isArray(result.data)) return;
    Object.keys(departedCache).forEach(k => delete departedCache[k]);
    result.data.forEach(r => { departedCache[String(r.rideId)] = r; });
    departedLoaded = true;
}

function addJoiner(rideId, ride, user) {
    if (!rideId || !user || !user.id) return;
    const key = String(rideId);
    const list = Array.isArray(joinerCache[key]) ? joinerCache[key] : [];
    const uid = String(user.id);
    // 去重口径必须与 listJoiners 一致：云端 fromRow 的记录 id 是数据库自增 id，
    // 真正的用户标识在 userId（owner_id）。只比 item.id 会漏判 → 重复报名产生重复记录、
    // 人数虚高（影响满员判断与签到汇总）。本地新加的行 id 可能为空，故两种字段都比对。
    if (list.some(item => String(item.userId || item.id) === uid)) return;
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
    if (joinersAccess) {
        joinersAccess.create({
            rideId: key,
            userName: row.name,
            avatarUrl: row.avatarUrl,
            rideTitle: row.rideTitle,
            rideDate: row.rideDate,
        });
    }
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

// 和我"共同参加过"的摩友：至少有一场已结算活动里双方都被判为 attended（真正到场）。
// 依赖 departedCache，调用前需 await loadDeparted()。返回 [{ id, name }]，用于评价权限与待评价列表。
function coAttendedRiders(myId) {
    const me = String(myId || '');
    const found = {};
    if (me) {
        Object.keys(departedCache).forEach(rideId => {
            const entry = departedCache[rideId];
            const outcomes = (entry && entry.outcomes) || {};
            const mine = outcomes[me];
            if (!mine || mine.status !== 'attended') return; // 我没真正到场，这场不算
            Object.keys(outcomes).forEach(uid => {
                if (uid === me) return;
                const other = outcomes[uid];
                if (!other || other.status !== 'attended') return; // 对方未到场，不算共同参加
                if (!found[uid]) found[uid] = { id: uid, name: other.name || '摩友' };
            });
        });
    }
    return Object.keys(found).map(k => found[k]);
}

// 判断两名摩友是否共同参加过活动（双方均 attended）。
function hasCoAttended(myId, otherId) {
    const me = String(myId || '');
    const other = String(otherId || '');
    if (!me || !other || me === other) return false;
    return Object.keys(departedCache).some(rideId => {
        const outcomes = (departedCache[rideId] && departedCache[rideId].outcomes) || {};
        const a = outcomes[me];
        const b = outcomes[other];
        return !!(a && a.status === 'attended' && b && b.status === 'attended');
    });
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
                const status = settled || 'upcoming';
                history.push({
                    id: 'join_' + rideId,
                    title: u.rideTitle || (departed[rideId] && departed[rideId].rideTitle) || '溜车活动',
                    date, role: '参加者', status, rideId: String(rideId), settled: !!settled,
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
                role: '参加者', status: rec.status, rideId: String(rideId), settled: true,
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
    loadDeparted,
    addJoiner,
    listJoiners,
    countFor,
    settleDeparture,
    outcomeOf,
    recordsOf,
    coAttendedRiders,
    hasCoAttended,
};
