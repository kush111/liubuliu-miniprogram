// 集合点名数据层（云端版）：checkins 表按 (ride_id, target_user_id) 存每条到齐标记，
// 所有人可读、登录用户可写（参与者互相勾选）。多人同时操作以云端为权威。
// 读写模型：页面加载时 await load(rideId) 拉该活动点名到缓存；mark/markAllArrived
// 写云端成功后更新缓存；summary 同步从缓存汇总用于渲染。演示模式仍支持强制开启。

const { cloud, cloudReady, isDemo } = require('./cloud');
const { createTableAccess } = require('./workbuddy-data-access');

const COLS = ['id', 'ride_id', 'target_user_id', 'status', 'marked_by', 'marked_by_name', 'marked_at', 'updated_at'];

const access = cloudReady ? createTableAccess(cloud, {
    table: 'checkins',
    columns: COLS,
    toRow(p) {
        const row = {};
        if (p.rideId !== undefined) row.ride_id = String(p.rideId);
        if (p.targetUserId !== undefined) row.target_user_id = String(p.targetUserId);
        if (p.status !== undefined) row.status = String(p.status || '');
        if (p.markedBy !== undefined) row.marked_by = String(p.markedBy || '');
        if (p.markedByName !== undefined) row.marked_by_name = String(p.markedByName || '');
        if (p.markedAt !== undefined) row.marked_at = String(p.markedAt || '');
        if (p.updatedAt !== undefined) row.updated_at = p.updatedAt;
        return row;
    },
    fromRow(row) {
        return {
            id: row.id,
            rideId: String(row.ride_id),
            targetUserId: String(row.target_user_id),
            status: row.status || '',
            by: row.marked_by || '',
            byName: row.marked_by_name || '',
            time: row.marked_at || '',
        };
    },
}) : null;

const cache = {}; // cache[rideId] = { [targetUserId]: rec }
const FORCE_KEY = 'moto_ride_checkin_force';

function readForce() {
    try {
        const v = wx.getStorageSync(FORCE_KEY);
        return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch (e) { return {}; }
}
function writeForce(map) {
    try { wx.setStorageSync(FORCE_KEY, map); } catch (e) { /* ignore */ }
}

async function load(rideId) {
    const key = String(rideId);
    if (!access) { if (!cache[key]) cache[key] = {}; return cache[key]; }
    const result = await access.list();
    if (result.error || !Array.isArray(result.data)) {
        if (!cache[key]) cache[key] = {};
        return cache[key];
    }
    const state = {};
    result.data.filter(r => r.rideId === key).forEach(r => {
        state[r.targetUserId] = { status: r.status, by: r.by, byName: r.byName, time: r.time, rowId: r.id };
    });
    cache[key] = state;
    return state;
}

// 出发时间到：优先用可延迟的 departAt（"YYYY-MM-DD HH:mm"），旧数据回退到集合日期+时间。
function isMeetingTimeReached(ride) {
    if (!ride) return false;
    const depart = String(ride.departAt || '');
    let target = NaN;
    const dm = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(depart);
    if (dm) {
        target = new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(dm[4]), Number(dm[5]), 0).getTime();
    } else if (ride.rideDate) {
        const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(ride.rideDate));
        const tm = /^(\d{2}):(\d{2})$/.exec(String(ride.meetTime || '00:00'));
        if (d) target = new Date(Number(d[1]), Number(d[2]) - 1, Number(d[3]), tm ? Number(tm[1]) : 0, tm ? Number(tm[2]) : 0, 0).getTime();
    }
    return Number.isFinite(target) && Date.now() >= target;
}

function isFull(ride) {
    if (!ride) return false;
    const max = Number(ride.maxRiders), joined = Number(ride.joinCount);
    return Number.isFinite(max) && max > 0 && Number.isFinite(joined) && joined >= max;
}

function canCheckIn(ride) {
    if (!ride) return false;
    if (isDemo && isForced(String(ride.id))) return true;
    return isFull(ride) && isMeetingTimeReached(ride);
}

function getRideState(rideId) {
    return cache[String(rideId)] || {};
}

// 标记到达状态：onway（我在路上，报在途）/ arrived（已到达，终态）/ delayed（我要晚到，可转已到）/
// absent（无法到达，终态·直接判违约）/ ''（清除，仅发起人可用）。
// 普通成员只能给"自己"按转移表标记：'' → onway → arrived / delayed；delayed → arrived（晚到后随时可确认到达）。
// 即晚到只能从在途进入，且晚到不是终态；arrived/absent 为终态不可再改（页面层校验）。
// 发起人可改任意成员状态（含清除）。出发时非 arrived 者由结算逻辑计入违约
// （onway/delayed/absent 都计违约；absent 为本人主动放弃，点击即锁终态、全员可见、结算必违约）。
async function mark(rideId, targetUserId, status, operator) {
    if (!rideId || !targetUserId) {
        return { ok: false, error: { code: 'INVALID_ARGS', message: '参数不完整' }, state: getRideState(rideId) };
    }
    const key = String(rideId);
    const state = cache[key] || (cache[key] = {});
    const st = status === 'arrived' ? 'arrived'
        : (status === 'delayed' ? 'delayed'
        : (status === 'onway' ? 'onway'
        : (status === 'absent' ? 'absent' : '')));
    const op = operator || {};
    const rec = {
        status: st,
        by: op.id ? String(op.id) : '',
        byName: op.name || '摩友',
        time: new Date().toISOString(),
    };
    if (!access) {
        if (st === '') delete state[String(targetUserId)];
        else state[String(targetUserId)] = rec;
        return { ok: true, error: null, state: state };
    }
    // 取消标记：写一条 status='' 的记录（summary 视为待确认），避免依赖 delete 的 id。
    const existed = state[String(targetUserId)];
    const payload = {
        rideId: key,
        targetUserId: String(targetUserId),
        status: st,
        markedBy: rec.by,
        markedByName: rec.byName,
        markedAt: rec.time,
        updatedAt: rec.time,
    };
    let result;
    if (existed && existed.rowId) result = await access.update(existed.rowId, payload);
    else result = await access.create(payload);
    // 写入失败必须如实返回：签到状态决定出发结算时的违约判定，
    // 若这里假装成功（旧实现无条件写缓存并 resolve），用户会看到「已标记到达」，
    // 但云端没有记录 → 2 秒后被轮询覆盖回未签到，出发时被判违约且无法申诉。
    if (result && result.error) {
        return { ok: false, error: result.error, state: state };
    }
    if (result && result.data) rec.rowId = result.data.id;
    state[String(targetUserId)] = rec;
    return { ok: true, error: null, state: state };
}

async function markAllArrived(rideId, joiners, operator) {
    const key = String(rideId);
    const state = cache[key] || (cache[key] = {});
    const op = operator || {};
    const time = new Date().toISOString();
    const targets = (Array.isArray(joiners) ? joiners : []).map(u => String(u.id || u.userId)).filter(Boolean);
    if (!access) {
        targets.forEach(id => { state[id] = { status: 'arrived', by: op.id || '', byName: op.name || '摩友', time }; });
        return state;
    }
    for (let i = 0; i < targets.length; i++) {
        const id = targets[i];
        const existed = state[id];
        const payload = {
            rideId: key, targetUserId: id, status: 'arrived',
            markedBy: op.id ? String(op.id) : '', markedByName: op.name || '摩友',
            markedAt: time, updatedAt: time,
        };
        const result = existed && existed.rowId ? await access.update(existed.rowId, payload) : await access.create(payload);
        const rec = { status: 'arrived', by: payload.markedBy, byName: payload.markedByName, time };
        if (result && result.data) rec.rowId = result.data.id;
        state[id] = rec;
    }
    return state;
}

function summary(rideId, joiners) {
    const state = getRideState(rideId);
    let arrived = 0, delayed = 0, onway = 0, absent = 0, pending = 0;
    const valid = ['arrived', 'delayed', 'onway', 'absent'];
    const list = (Array.isArray(joiners) ? joiners : []).map(u => {
        const rec = state[String(u.id)] || {};
        const status = valid.indexOf(rec.status) >= 0 ? rec.status : '';
        if (status === 'arrived') arrived += 1;
        else if (status === 'delayed') delayed += 1;
        else if (status === 'onway') onway += 1;
        else if (status === 'absent') absent += 1;
        else pending += 1;
        return Object.assign({}, u, { checkStatus: status, checkBy: rec.byName || '', checkTime: rec.time || '' });
    });
    return { list, arrived, delayed, onway, absent, pending, total: list.length, allArrived: list.length > 0 && arrived === list.length };
}

function setForced(rideId, on) {
    const all = readForce();
    if (on) all[String(rideId)] = true;
    else delete all[String(rideId)];
    writeForce(all);
}
function isForced(rideId) {
    return readForce()[String(rideId)] === true;
}

function clearCache() {
    Object.keys(cache).forEach(k => delete cache[k]);
}

module.exports = {
    load,
    isMeetingTimeReached,
    isFull,
    canCheckIn,
    getRideState,
    mark,
    markAllArrived,
    summary,
    setForced,
    isForced,
    clearCache,
};
