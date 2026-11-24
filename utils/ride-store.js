// 溜车活动数据访问层：只依赖 utils/cloud.js 的唯一客户端实例。
// owner_id 由服务端 DEFAULT auth.uid() 与 RLS 决定，前端不注入、不手传。
// 所有方法统一返回 { data, error }，不 reject。

const { cloud } = require('./cloud');
const { createTableAccess } = require('./workbuddy-data-access');
const riderRecords = require('./rider-records');

const TABLE = 'rides';

// 报名关系存云端 ride_joiners 表（见 rider-records）。"我报名的活动"从报名名单派生，
// 不再用本机 moto_joined_rides，确保跨设备一致。加载列表时先刷新报名名单缓存。
function ensureRoster() {
    return Promise.all([riderRecords.load(), riderRecords.loadDeparted()]);
}

// 与数据库表字段一一对应。列清单即 select 的字段，保持大小写一致。
const COLUMNS = [
    'id',
    'owner_id',
    'owner_name',
    'owner_avatar',
    'title',
    'route',
    'route_points',
    'route_path',
    'ride_date',
    'meet_time',
    'meet_point',
    'meet_address',
    'meet_lat',
    'meet_lng',
    'city',
    'bike_type',
    'max_riders',
    'join_count',
    'status',
    'depart_at',
    'delay_count',
    'ended_at',
    'ended_by',
    'ended_by_name',
    'note',
    'created_at',
];

// 骑行路线坐标点：云端 TEXT 存 JSON 串 [{lat,lng,name}]，越多点越接近真实路线。
// 解析失败一律回退空数组，绝不因脏数据让详情页崩溃。
function parseRoutePoints(value) {
    if (!value) return [];
    let arr = value;
    if (typeof value === 'string') {
        try { arr = JSON.parse(value); } catch (e) { return []; }
    }
    if (!Array.isArray(arr)) return [];
    return arr
        .filter(p => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)))
        .map(p => ({
            lat: Number(p.lat),
            lng: Number(p.lng),
            name: typeof p.name === 'string' ? p.name : '',
        }));
}

function serializeRoutePoints(points) {
    if (!Array.isArray(points) || points.length === 0) return '';
    const clean = points
        .filter(p => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)))
        .map(p => ({ lat: Number(p.lat), lng: Number(p.lng), name: String(p.name || '') }));
    return clean.length ? JSON.stringify(clean) : '';
}

// 真实路线坐标（服务端 OSRM 算路写回的沿道路点串）。结构与 route_points 同为 [{lat,lng}]。
// 与关键途经点分开解析：途经点带 name 用于打点，路线点只用于连线。
function parseRoutePath(value) {
    if (!value) return [];
    let arr = value;
    if (typeof value === 'string') {
        try { arr = JSON.parse(value); } catch (e) { return []; }
    }
    if (!Array.isArray(arr)) return [];
    return arr
        .filter(p => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)))
        .map(p => ({ lat: Number(p.lat), lng: Number(p.lng) }));
}

// 兼容旧数据：没有 city 字段时，尝试从集合地址里解析城市名，再用经纬度最近邻兜底。
const CITY_SUFFIX_RE = /([\u4e00-\u9fa5]{2,8}?)(市|地区|自治州)/;
function extractCity(row) {
    const { nearestCity } = require('./city-store');
    const address = row && typeof row.meet_address === 'string' ? row.meet_address : '';
    const m = CITY_SUFFIX_RE.exec(address.replace(/^中国/, ''));
    if (m && m[1]) return m[1];
    const lat = Number(row && row.meet_lat);
    const lng = Number(row && row.meet_lng);
    if (Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)) {
        const match = nearestCity(lat, lng);
        if (match && match.city) return match.city;
    }
    return '';
}

// 云端行 -> 视图对象：补齐展示所需的派生字段。
function fromRow(row) {
    const max = Number(row.max_riders);
    const joined = Number(row.join_count);
    const lat = Number(row.meet_lat);
    const lng = Number(row.meet_lng);
    return {
        id: String(row.id),
        ownerId: row.owner_id ? String(row.owner_id) : '',
        ownerName: row.owner_name || '匿名摩友',
        ownerAvatar: row.owner_avatar || '',
        title: row.title || '未命名活动',
        route: row.route || '',
        routePoints: parseRoutePoints(row.route_points),
        routePath: parseRoutePath(row.route_path),
        rideDate: row.ride_date || '',
        meetTime: row.meet_time || '',
        meetPoint: row.meet_point || '',
        meetAddress: row.meet_address || '',
        meetLat: Number.isFinite(lat) && row.meet_lat !== '' && row.meet_lat !== null && row.meet_lat !== undefined ? lat : null,
        meetLng: Number.isFinite(lng) && row.meet_lng !== '' && row.meet_lng !== null && row.meet_lng !== undefined ? lng : null,
        city: row.city || extractCity(row) || '',
        bikeType: row.bike_type || '不限车型',
        maxRiders: Number.isFinite(max) ? max : 0,
        joinCount: Number.isFinite(joined) ? joined : 0,
        // status 三态：active 进行中 / ended 已出发 / cancelled 已取消（发起人无法到达且无人接手）。
        status: row.status === 'ended' ? 'ended' : (row.status === 'cancelled' ? 'cancelled' : 'active'),
        // 出发时间：新数据存 depart_at（如 2026-11-20 09:30），旧数据回退到集合日期+时间。
        departAt: row.depart_at || ((row.ride_date || '') + (row.meet_time ? ' ' + row.meet_time : '')),
        delayCount: Number(row.delay_count) || 0,
        endedAt: row.ended_at || '',
        endedBy: row.ended_by ? String(row.ended_by) : '',
        endedByName: row.ended_by_name || '',
        note: row.note || '',
        createdAt: row.created_at || '',
        spotsLeft: Number.isFinite(max) ? Math.max(0, max - (Number.isFinite(joined) ? joined : 0)) : 0,
    };
}

// 表单对象 -> 待写字段：只返回本次真正要提交的列，不含 owner_id / id / created_at。
function toRow(form) {
    const source = form && typeof form === 'object' ? form : {};
    const row = {};
    const text = value => (typeof value === 'string' ? value.trim() : '');

    // 发布人快照：名称 + 头像。演示模式下头像是 chooseAvatar 的临时路径或 base64；
    // 真实云端应改为头像云存储地址，避免把大图写进活动表。
    const ownerName = text(source.ownerName);
    if (ownerName !== '') row.owner_name = ownerName;

    const ownerAvatar = text(source.ownerAvatar);
    if (ownerAvatar !== '') row.owner_avatar = ownerAvatar;

    // 发起权转交：仅在显式传入 ownerId 时写 owner_id。
    // 安全不由前端保证——云端 RLS 限定"只有当前 owner 能改，且新 owner 必须是本活动报名者"。
    const ownerId = text(source.ownerId);
    if (ownerId !== '') row.owner_id = ownerId;

    const title = text(source.title);
    if (title !== '') row.title = title;

    const route = text(source.route);
    if (route !== '') row.route = route;

    // 路线坐标：关键点始终写入（含清空），保证发布人修改路线后能覆盖旧坐标。
    row.route_points = serializeRoutePoints(source.routePoints);
    // 真实沿路坐标串：前端即时算路成功时一并写入，让详情页发布后立刻显示曲线，
    // 不必等服务端每小时任务。未算出（未配 key / 失败）时不写此字段，保留旧值或交给服务端兜底。
    if (Array.isArray(source.routePath) && source.routePath.length >= 2) {
        row.route_path = serializeRoutePoints(source.routePath);
    }

    const rideDate = text(source.rideDate);
    if (rideDate !== '') row.ride_date = rideDate;

    const meetTime = text(source.meetTime);
    if (meetTime !== '') row.meet_time = meetTime;

    const meetPoint = text(source.meetPoint);
    if (meetPoint !== '') row.meet_point = meetPoint;

    const meetAddress = text(source.meetAddress);
    if (meetAddress !== '') row.meet_address = meetAddress;

    const hasLat = source.meetLat !== '' && source.meetLat !== null && source.meetLat !== undefined;
    const meetLat = Number(source.meetLat);
    if (hasLat && Number.isFinite(meetLat)) row.meet_lat = meetLat;

    const hasLng = source.meetLng !== '' && source.meetLng !== null && source.meetLng !== undefined;
    const meetLng = Number(source.meetLng);
    if (hasLng && Number.isFinite(meetLng)) row.meet_lng = meetLng;

    const city = text(source.city);
    if (city !== '') row.city = city;

    const bikeType = text(source.bikeType);
    if (bikeType !== '') row.bike_type = bikeType;

    const maxRiders = Number(source.maxRiders);
    if (Number.isFinite(maxRiders) && maxRiders > 0) row.max_riders = Math.floor(maxRiders);

    if (typeof source.note === 'string') row.note = source.note.trim();

    const joinCount = Number(source.joinCount);
    if (Number.isFinite(joinCount) && joinCount >= 0) row.join_count = Math.floor(joinCount);

    // 活动状态：active（报名进行中）/ ended（已出发）/ cancelled（已取消，均不出现在发现页）
    const status = text(source.status);
    if (status === 'ended' || status === 'active' || status === 'cancelled') row.status = status;
    const endedAt = text(source.endedAt);
    if (endedAt !== '') row.ended_at = endedAt;
    const departAt = text(source.departAt);
    if (departAt !== '') row.depart_at = departAt;
    const delayCount = Number(source.delayCount);
    if (Number.isFinite(delayCount) && delayCount >= 0) row.delay_count = Math.floor(delayCount);
    const endedBy = text(source.endedBy);
    if (endedBy !== '') row.ended_by = endedBy;
    const endedByName = text(source.endedByName);
    if (endedByName !== '') row.ended_by_name = endedByName;

    return row;
}

const access = createTableAccess(cloud, {
    table: TABLE,
    columns: COLUMNS,
    fromRow,
    toRow,
    orderBy: { column: 'created_at', ascending: false },
});

// 人数校正：演示模式下"参加人员"含预置摩友，报名人数以名单为准，
// 保证首页名额、详情报名情况、参加人员列表三处数字一致。
function decorateCount(ride) {
    if (!ride) return ride;
    const riderRecords = require('./rider-records');
    const count = riderRecords.countFor(ride.id, ride.maxRiders);
    return Object.assign({}, ride, {
        joinCount: count,
        spotsLeft: ride.maxRiders > 0 ? Math.max(0, ride.maxRiders - count) : ride.spotsLeft,
    });
}

function decorateList(result) {
    if (result.error || !Array.isArray(result.data)) return result;
    return {
        data: result.data.map(decorateCount),
        error: result.error,
    };
}

// 全部活动（含已出发）：详情页、我的历史使用。
// 先并行刷新报名名单与出发结算缓存，保证人数/名单口径来自云端最新数据。
function listAll() {
    return ensureRoster().then(() => access.list()).then(decorateList);
}

// 发现页列表：已出发、已取消的活动都不再展示
function list() {
    return listAll().then(result => {
        if (result.error || !Array.isArray(result.data)) return result;
        return {
            data: result.data.filter(item => item.status !== 'ended' && item.status !== 'cancelled'),
            error: result.error,
        };
    });
}

function create(form, session) {
    const user = session && session.user ? session.user : {};
    const payload = Object.assign({}, form, {
        ownerName: user.name || '',
        ownerAvatar: user.avatarUrl || '',
        joinCount: 0,
        // 出发时间初始 = 集合日期 + 集合时间，之后可由发起人延迟。
        departAt: (form.rideDate || '') + (form.meetTime ? ' ' + form.meetTime : ''),
        delayCount: 0,
    });
    return access.create(payload).then(result => {
        if (!result.error && result.data && user.id) {
            // 发起人天然参加：发布即把自己写入报名名单，占一个名额。
            // 这样发布后就是 1/N，其他人报名凑满即可触发点名，发起人无需再手动报名。
            const riderRecords = require('./rider-records');
            riderRecords.addJoiner(String(result.data.id), result.data, {
                id: String(user.id),
                name: user.name || '发起人',
                avatarUrl: user.avatarUrl || '',
            });
        }
        return { data: decorateCount(result.data), error: result.error };
    });
}

function getById(id) {
    if (!id) {
        return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '缺少活动 id' } });
    }
    // 已出发活动仍可打开详情（从"我的"历史进入），所以用 listAll
    return listAll().then(result => {
        if (result.error) return { data: null, error: result.error };
        const rows = Array.isArray(result.data) ? result.data : [];
        const found = rows.filter(item => item.id === String(id))[0] || null;
        return { data: found, error: null };
    });
}

// 报名：在服务端行上把 join_count +1。RLS 下 update 命中 0 行会返回明确错误。
// 成功后把「用户 -> 活动」关系记到本地，供"我已参加"列表使用。
function join(activity, session) {
    if (!activity || !activity.id) {
        return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '活动不存在' } });
    }
    const ENDED_ERROR = { data: null, error: { code: 'ENDED', message: '活动已出发，停止报名' } };
    if (activity.status === 'ended') return Promise.resolve(ENDED_ERROR);

    // 二次校验：传入的 activity 可能是结束前缓存的旧对象，重新读一次最新状态与人数。
    return getById(activity.id).then(fresh => {
        if (fresh.error) return { data: null, error: fresh.error };
        if (!fresh.data) return { data: null, error: { code: 'NOT_FOUND', message: '活动不存在' } };
        if (fresh.data.status === 'ended') return ENDED_ERROR;
        if (fresh.data.maxRiders > 0 && fresh.data.joinCount >= fresh.data.maxRiders) {
            return { data: null, error: { code: 'FULL', message: '本场活动已满员' } };
        }
        const current = fresh.data;
        const userId = session && session.user && session.user.id ? String(session.user.id) : '';
        const rideId = String(current.id);
        // 云端：报名只写 ride_joiners（报名者自己的行），不更新 rides 表；
        // RLS 保证非发起人不能改活动，人数由名单实时派生。
        if (!userId) {
            return Promise.resolve({ data: null, error: { code: 'NO_SESSION', message: '请先登录' } });
        }
        const user = session && session.user ? session.user : {};
        riderRecords.addJoiner(rideId, current, {
            id: userId,
            name: user.name || '摩友',
            avatarUrl: user.avatarUrl || '',
        });
        return Promise.resolve({ data: current, error: null });
    });
}

// 出发时间字符串 -> Date（兼容 "YYYY-MM-DD HH:mm" 与 ISO）。
function parseDepartAt(value) {
    const s = String(value || '');
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(s);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0);
    const t = Date.parse(s);
    return Number.isFinite(t) ? new Date(t) : null;
}

function formatDepartAt(date) {
    const p = n => String(n).padStart(2, '0');
    return date.getFullYear() + '-' + p(date.getMonth() + 1) + '-' + p(date.getDate())
        + ' ' + p(date.getHours()) + ':' + p(date.getMinutes());
}

// 发起人修改骑行路线（文字描述 + 地图坐标点）。只有发起人可操作，真实云端由 RLS 兜底。
// path：前端即时算出的真实沿路坐标串；仅在成功时传入覆盖，失败不传则保留旧路线曲线。
function updateRoute(activity, session, routeText, points, path) {
    if (!activity || !activity.id) {
        return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '活动不存在' } });
    }
    const user = session && session.user ? session.user : {};
    const uid = user.id ? String(user.id) : '';
    if (!uid) {
        return Promise.resolve({ data: null, error: { code: 'NO_SESSION', message: '请先登录' } });
    }
    if (activity.ownerId && activity.ownerId !== uid) {
        return Promise.resolve({ data: null, error: { code: 'NO_PERMISSION', message: '只有发起人可以修改路线' } });
    }
    const patch = {
        route: typeof routeText === 'string' ? routeText.trim() : '',
        routePoints: Array.isArray(points) ? points : [],
    };
    if (Array.isArray(path) && path.length >= 2) {
        patch.routePath = path; // toRow 会序列化到 route_path 列
    }
    return access.update(activity.id, patch);
}

// 发起人延迟出发：把出发时间往后推 minutes 分钟，累加延迟次数。
// 只有发起人可操作（RLS 也保证）。返回更新后的活动。
function delayDeparture(activity, session, minutes) {
    if (!activity || !activity.id) {
        return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '活动不存在' } });
    }
    if (activity.status === 'ended') {
        return Promise.resolve({ data: null, error: { code: 'ENDED', message: '活动已出发' } });
    }
    const user = session && session.user ? session.user : {};
    const uid = user.id ? String(user.id) : '';
    if (!uid) {
        return Promise.resolve({ data: null, error: { code: 'NO_SESSION', message: '请先登录' } });
    }
    if (activity.ownerId && activity.ownerId !== uid) {
        return Promise.resolve({ data: null, error: { code: 'NO_PERMISSION', message: '只有发起人可以延迟出发' } });
    }
    const step = Number(minutes);
    const add = Number.isFinite(step) && step > 0 ? Math.floor(step) : 15;
    const base = parseDepartAt(activity.departAt) || new Date(Date.now() + add * 60000);
    base.setMinutes(base.getMinutes() + add);
    return access.update(activity.id, {
        departAt: formatDepartAt(base),
        delayCount: (Number(activity.delayCount) || 0) + 1,
    });
}

// 发起人确认出发：写入 status=ended（已出发）与确认人/时间。
// 出发后活动从发现页移除，不能报名或点名。真实云端由 RLS 保证只有 owner 能更新；前端也校验一次。
// origin='auto' 表示超时自动结束（客户端即时补强），结束人标记"系统自动"，与服务端定时任务口径一致。
function end(activity, session, origin) {
    if (!activity || !activity.id) {
        return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '活动不存在' } });
    }
    if (activity.status === 'ended') {
        return Promise.resolve({ data: null, error: { code: 'ALREADY_ENDED', message: '活动已出发' } });
    }
    const isAuto = origin === 'auto';
    const user = session && session.user ? session.user : {};
    const uid = user.id ? String(user.id) : '';
    if (!uid) {
        return Promise.resolve({ data: null, error: { code: 'NO_SESSION', message: '请先登录' } });
    }
    if (activity.ownerId && activity.ownerId !== uid) {
        return Promise.resolve({ data: null, error: { code: 'NO_PERMISSION', message: '只有发起人可以确认出发' } });
    }
    return access.update(activity.id, {
        status: 'ended',
        endedAt: new Date().toISOString(),
        endedBy: isAuto ? 'system' : uid,
        endedByName: isAuto ? '系统自动' : (user.name || '摩友'),
    }).then(async result => {
        // 出发结算：把点名结果固化到履约记录，未签到者计入违约率。
        // 关键：结算前先从云端拉取最新点名与名单，避免用到发起人本地陈旧缓存，
        // 把已标记"我已到达"的摩友误判为违约（状态未同步导致的履约率错误）。
        if (!result.error) {
            const riderRecords = require('./rider-records');
            const checkinStore = require('./checkin-store');
            await Promise.all([
                checkinStore.load(activity.id),
                riderRecords.load(),
                riderRecords.loadDeparted(),
            ]);
            const joiners = riderRecords.listJoiners(activity.id, '', activity.maxRiders);
            const checkin = checkinStore.summary(activity.id, joiners);
            riderRecords.settleDeparture(activity.id, checkin.list, activity);
        }
        return result;
    });
}

// 超时活动即时结束（客户端补强）：活动仍进行中、未延迟出发、集合时间已过去超过 1 小时。
// 服务端每小时定时任务为准，本函数让发起人在打开/停留详情页时能立刻结束，不必等下一轮任务。
// 结算逻辑完全复用 end('auto')，带 departed 缓存防重 + 服务端 NOT EXISTS，重复触发安全。
function autoEndIfOverdue(activity, session) {
    if (!activity || !activity.id) {
        return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '活动不存在' } });
    }
    if (activity.status === 'ended') {
        return Promise.resolve({ data: null, error: { code: 'ALREADY_ENDED', message: '活动已结束' } });
    }
    // 点过延迟出发的活动一律不自动结束（发起人明确要延期）。
    if ((Number(activity.delayCount) || 0) > 0) {
        return Promise.resolve({ data: null, error: { code: 'DELAYED', message: '已延迟出发' } });
    }
    const departAt = activity.departAt || '';
    if (!departAt) {
        return Promise.resolve({ data: null, error: { code: 'NO_DEPART_TIME', message: '无集合时间' } });
    }
    // departAt 形如 "YYYY-MM-DD HH:mm"，iOS 不认 '-' 分隔，统一替换为 '/' 再解析。
    const start = new Date(departAt.replace(/-/g, '/')).getTime();
    if (!isFinite(start) || Date.now() - start <= 60 * 60 * 1000) {
        return Promise.resolve({ data: null, error: { code: 'NOT_OVERDUE', message: '未超时' } });
    }
    return end(activity, session, 'auto');
}

// 发起人身份判定（前端口径，安全边界仍由云端 RLS 保证）：
// owner_id 精确匹配优先；历史 anon 脏数据用「会话昵称 === 发布人快照名」兜底，
// 与 detail 页 refreshJoined 的 isOwner 判定保持同一口径。
function ownerMatches(activity, session) {
    const user = session && session.user ? session.user : {};
    const uid = user.id ? String(user.id) : '';
    if (!uid) return false;
    const ownerId = activity && activity.ownerId ? String(activity.ownerId) : '';
    if (ownerId === uid) return true;
    const missing = !ownerId || ownerId === 'anon' || ownerId === 'undefined' || ownerId === 'null';
    const myName = user.name || '';
    return !!(missing && myName && String((activity && activity.ownerName) || '') === myName);
}

// 发起权转交：发起人无法到达时，把活动交给一名接任报名者。
// 云端 RLS 限定只有当前 owner 能改，且新 owner 必须在本活动报名名单内——转给外人会被拒绝。
// 同时更新 owner_name/owner_avatar 快照，让新发起人在各处正确显示。
function transferOwner(activity, session, successor) {
    if (!activity || !activity.id) {
        return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '活动不存在' } });
    }
    if (!successor || !successor.id) {
        return Promise.resolve({ data: null, error: { code: 'NO_SUCCESSOR', message: '没有可接任的摩友' } });
    }
    const user = session && session.user ? session.user : {};
    const uid = user.id ? String(user.id) : '';
    if (!uid) {
        return Promise.resolve({ data: null, error: { code: 'NO_SESSION', message: '请先登录' } });
    }
    if (!ownerMatches(activity, session)) {
        return Promise.resolve({ data: null, error: { code: 'NO_PERMISSION', message: '只有发起人可以转交' } });
    }
    return access.update(activity.id, {
        ownerId: String(successor.id),
        ownerName: successor.name || '摩友',
        ownerAvatar: successor.avatarUrl || '',
    });
}

// 活动取消：发起人无法到达且没有任何人可接手时取消。
// 只写 status=cancelled + 取消人/时间，绝不做出发结算——取消的活动不产生 attended/absent，
// 因此不进入任何人的违约率/履约率统计（rider-records 仅以 departed 表为分母）。
function cancelRide(activity, session) {
    if (!activity || !activity.id) {
        return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '活动不存在' } });
    }
    if (activity.status === 'ended' || activity.status === 'cancelled') {
        return Promise.resolve({ data: null, error: { code: 'ALREADY_CLOSED', message: '活动已结束' } });
    }
    const user = session && session.user ? session.user : {};
    const uid = user.id ? String(user.id) : '';
    if (!uid) {
        return Promise.resolve({ data: null, error: { code: 'NO_SESSION', message: '请先登录' } });
    }
    if (!ownerMatches(activity, session)) {
        return Promise.resolve({ data: null, error: { code: 'NO_PERMISSION', message: '只有发起人可以取消' } });
    }
    return access.update(activity.id, {
        status: 'cancelled',
        endedAt: new Date().toISOString(),
        endedBy: uid,
        endedByName: '活动取消',
    });
}

function remove(id) {
    return access.remove(id);
}

// 我发起的活动：基于列表按 owner_id 过滤（owner_id 来自会话，非安全边界）。
function listMine(ownerId) {
    return listAll().then(result => {
        if (result.error) return { data: null, error: result.error };
        const rows = Array.isArray(result.data) ? result.data : [];
        const mine = ownerId ? rows.filter(item => item.ownerId === String(ownerId)) : [];
        return { data: mine, error: null };
    });
}

// 我已参加的活动：我报名过的 + 我发起的（发起人天然参加），按 id 去重。
// 报名关系来自云端名单：扫描每个活动的成员，判断当前用户是否在其中。
function listJoined(userId) {
    return listAll().then(result => {
        if (result.error) return { data: null, error: result.error };
        const rows = Array.isArray(result.data) ? result.data : [];
        if (!userId) return { data: [], error: null };
        const key = String(userId);
        const joined = rows.filter(item => {
            if (item.ownerId === key) return true;
            const members = riderRecords.listJoiners(item.id, '', item.maxRiders);
            return members.some(u => !u.demo && String(u.userId || u.id) === key);
        });
        return { data: joined, error: null };
    });
}

// 当前用户是否已报名某活动：从云端名单判断（同步读缓存，页面已进入详情时名单已加载）。
function isJoined(userId, rideId) {
    if (!userId || !rideId) return false;
    const members = riderRecords.listJoiners(rideId, '', 0);
    return members.some(u => !u.demo && String(u.userId || u.id) === String(userId));
}

module.exports = {
    list,
    listAll,
    create,
    getById,
    join,
    end,
    autoEndIfOverdue,
    transferOwner,
    cancelRide,
    delayDeparture,
    updateRoute,
    remove,
    listMine,
    listJoined,
    isJoined,
};
