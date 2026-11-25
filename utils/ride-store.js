// 溜车活动数据访问层：只依赖 utils/cloud.js 的唯一客户端实例。
// owner_id 由服务端 DEFAULT auth.uid() 与 RLS 决定，前端不注入、不手传。
// 所有方法统一返回 { data, error }，不 reject。

const { cloud } = require('./cloud');
const { createTableAccess } = require('./workbuddy-data-access');
const riderRecords = require('./rider-records');
const avatarUtil = require('./avatar-util');

const TABLE = 'rides';

// 报名关系存云端 ride_joiners 表（见 rider-records）。"我报名的活动"从报名名单派生，
// 不再用本机 moto_joined_rides，确保跨设备一致。加载列表时先刷新报名名单缓存。
// 默认走轻量名单（不含头像快照）；确实需要头像快照时显式传 { light: false }。
function ensureRoster(opts) {
    const full = !!(opts && opts.light === false);
    return Promise.all([
        full ? riderRecords.load() : riderRecords.loadLight(),
        riderRecords.loadDeparted(),
    ]);
}

// 与数据库表字段一一对应。列清单即 select 的字段，保持大小写一致。
//
// 分两套列，按场景取窄：
// - LIST_COLUMNS：发现页/我的页列表只要摘要字段。刻意不含 owner_avatar（每行 5~6KB 的
//   base64 头像，15 行就 85KB）与 route_path（历史路线 polyline，全表 51KB，代码里已无任何读取）、
//   route_points（老路线点，仅详情页兜底用）。卡片头像改由 user_profiles 提供（一次拉、可缓存）。
// - DETAIL_COLUMNS：详情页单条查询，补回发起人头像与老路线点，保证历史活动仍有目的地可看。
// 这样发现页每次只传约 1KB 摘要，而不是 137KB 的全字段。
const LIST_COLUMNS = [
    'id',
    'owner_id',
    'owner_name',
    'title',
    // 目的地位置（新版）：名称/地址/经纬度，结构与集合地点 meet_* 完全对齐
    'destination_point',
    'destination_address',
    'destination_lat',
    'destination_lng',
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

// 详情页专用：单条记录，多传几 KB 换来发起人头像与历史路线兜底，代价可接受。
const DETAIL_COLUMNS = LIST_COLUMNS.concat([
    'owner_avatar',
    'route',
    'route_points',
]);

// 老活动路线坐标点：云端 TEXT 存 JSON 串 [{lat,lng,name}]。
// 新版已改用目的地位置字段，此函数仅用于老数据兜底（取最后一个点当目的地坐标）。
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

// 历史脏数据清洗：早期选点没拿到 POI 名称时会写入「所选位置」这类占位文案，
// 直接展示会让卡片看起来像没填目的地。这里统一当成空值，交给页面用「目的地待定」兜底。
const PLACEHOLDER_LOCATIONS = ['所选位置', '地图选点', '当前位置', '选择位置', '未命名地点'];

function cleanPlaceName(value) {
    const raw = typeof value === 'string' ? value.trim() : '';
    if (raw === '') return '';
    return PLACEHOLDER_LOCATIONS.indexOf(raw) >= 0 ? '' : raw;
}

// 云端行 -> 视图对象：补齐展示所需的派生字段。
function fromRow(row) {
    const max = Number(row.max_riders);
    const joined = Number(row.join_count);
    const lat = Number(row.meet_lat);
    const lng = Number(row.meet_lng);
    // 目的地位置：优先新版 destination_* 列；老活动没有这些列时，用旧路线名的终点兜底，
    // 保证历史活动在详情页仍有目的地可看、可导航，不会因字段升级变空白。
    const destLatNum = Number(row.destination_lat);
    const destLngNum = Number(row.destination_lng);
    const hasDestCoord = Number.isFinite(destLatNum) && Number.isFinite(destLngNum)
        && row.destination_lat !== '' && row.destination_lat !== null && row.destination_lat !== undefined;
    const legacyPoints = parseRoutePoints(row.route_points);
    const legacyEnd = legacyPoints.length ? legacyPoints[legacyPoints.length - 1] : null;
    const destinationLat = hasDestCoord ? destLatNum : (legacyEnd ? legacyEnd.lat : null);
    const destinationLng = hasDestCoord ? destLngNum : (legacyEnd ? legacyEnd.lng : null);
    const destinationPoint = cleanPlaceName(row.destination_point)
        || cleanPlaceName(row.route)
        || (legacyEnd ? cleanPlaceName(legacyEnd.name) : '');
    const destinationAddress = cleanPlaceName(row.destination_address);
    return {
        id: String(row.id),
        ownerId: row.owner_id ? String(row.owner_id) : '',
        ownerName: row.owner_name || '匿名摩友',
        ownerAvatar: avatarUtil.normalizeImageUrl(row.owner_avatar),
        title: row.title || '未命名活动',
        destination: destinationPoint,
        destinationPoint: destinationPoint,
        destinationAddress: destinationAddress,
        destinationLat: destinationLat,
        destinationLng: destinationLng,
        rideDate: row.ride_date || '',
        meetTime: row.meet_time || '',
        meetPoint: cleanPlaceName(row.meet_point),
        meetAddress: cleanPlaceName(row.meet_address),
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

    // 头像：只写可跨设备显示的地址。微信临时路径（http://tmp/、wxfile://）写进活动表后，
    // 别人看到的发起人头像就是裂图，因此这里统一清洗掉。
    const ownerAvatar = avatarUtil.normalizeImageUrl(text(source.ownerAvatar));
    if (ownerAvatar !== '') row.owner_avatar = ownerAvatar;

    // 发起权转交：仅在显式传入 ownerId 时写 owner_id。
    // 安全不由前端保证——云端 RLS 限定"只有当前 owner 能改，且新 owner 必须是本活动报名者"。
    const ownerId = text(source.ownerId);
    if (ownerId !== '') row.owner_id = ownerId;

    const title = text(source.title);
    if (title !== '') row.title = title;

    // 目的地位置：名称/地址始终写入（含清空），保证修改后能覆盖旧值。
    // 占位文案（如「所选位置」）不当作地点名写库，避免发现页卡片显示占位语。
    const destinationPoint = cleanPlaceName(text(source.destinationPoint !== undefined ? source.destinationPoint : source.destination));
    if (destinationPoint !== '') row.destination_point = destinationPoint;
    const destinationAddress = text(source.destinationAddress);
    if (destinationAddress !== '') row.destination_address = destinationAddress;
    // 坐标显式传 null 时写空串覆盖旧值，避免"手填模式改回后旧坐标残留"。
    const hasDestLat = source.destinationLat !== '' && source.destinationLat !== null && source.destinationLat !== undefined;
    const destLat = Number(source.destinationLat);
    if (hasDestLat && Number.isFinite(destLat)) row.destination_lat = destLat;
    else if (Object.prototype.hasOwnProperty.call(source, 'destinationLat')) row.destination_lat = '';
    const hasDestLng = source.destinationLng !== '' && source.destinationLng !== null && source.destinationLng !== undefined;
    const destLng = Number(source.destinationLng);
    if (hasDestLng && Number.isFinite(destLng)) row.destination_lng = destLng;
    else if (Object.prototype.hasOwnProperty.call(source, 'destinationLng')) row.destination_lng = '';

    const rideDate = text(source.rideDate);
    if (rideDate !== '') row.ride_date = rideDate;

    const meetTime = text(source.meetTime);
    if (meetTime !== '') row.meet_time = meetTime;

    const meetPoint = cleanPlaceName(text(source.meetPoint));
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
    columns: LIST_COLUMNS,
    fromRow,
    toRow,
    orderBy: { column: 'created_at', ascending: false },
});

// 人数校正：演示模式下"参加人员"含预置摩友，报名人数以名单为准，
// 保证首页名额、详情报名情况、参加人员列表三处数字一致。
// 名单缓存里没有这场活动时（详情页单条查询不再预拉全表名单），退回用行里的 join_count，
// 避免先闪一个 0/N 再被名单修正。
function decorateCount(ride) {
    if (!ride) return ride;
    const riderRecords = require('./rider-records');
    const count = riderRecords.hasRoster(ride.id)
        ? riderRecords.countFor(ride.id, ride.maxRiders)
        : (Number(ride.joinCount) || 0);
    return Object.assign({}, ride, {
        joinCount: count,
        spotsLeft: ride.maxRiders > 0 ? Math.max(0, ride.maxRiders - count) : ride.spotsLeft,
    });
}

function decorateList(result) {
    if (result.error || !Array.isArray(result.data)) return result;
    // 回填活动状态与发起人：履约统计要据此区分「已取消」，活动记录要据此标出发起人。
    riderRecords.setRideMeta(result.data);
    return {
        data: result.data.map(decorateCount),
        error: result.error,
    };
}

// 全部活动（含已出发）：详情页、我的历史使用。
// 名单与活动并行拉：decorateList 里要按名单校正人数，等两边都回来再算，
// 这样只需 1 轮网络往返，而不是「先等名单、再查活动」的 2 轮。
function listAll(opts) {
    return Promise.all([ensureRoster(opts), access.list()])
        .then(parts => decorateList(parts[1]));
}

// 发现页列表：已出发、已取消的活动都不再展示
function list(opts) {
    return listAll(opts).then(result => {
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
            }).catch(() => { /* 自动报名落库失败不阻断发布；addJoiner 内部已回滚缓存 */ });
        }
        return { data: decorateCount(result.data), error: result.error };
    });
}

// 按 id 取单条活动（详情页用）。
// 原实现走 listAll()：先拉全表报名名单、再拉整张 rides 表，最后在内存里 filter 一条。
// rides 全表 137KB（头像 base64 + 历史路线 polyline），详情页每轮询一次就是一次全表传输。
// 改为按主键精确查询，单条约 6KB。
// opts.light=true：只取摘要列（几百字节），给 2 秒轮询用；调用方需把结果合并到已有 ride 上，
// 因为它不含发起人头像与历史路线点。
function getById(id, opts) {
    if (!id) {
        return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '缺少活动 id' } });
    }
    const light = !!(opts && opts.light);
    const columns = light ? LIST_COLUMNS : DETAIL_COLUMNS;
    return access.findById(String(id), { columns }).then(result => {
        if (result.error) return { data: null, error: result.error };
        if (!result.data) return { data: null, error: null };
        // 详情页可能没走列表，这里也回填一次，保证履约统计能识别已取消、记录能标出发起人。
        riderRecords.setRideMeta([result.data]);
        return { data: decorateCount(result.data), error: null };
    });
}

// 报名：在服务端行上把 join_count +1。RLS 下 update 命中 0 行会返回明确错误。
// 成功后把「用户 -> 活动」关系记到本地，供"我已参加"列表使用。
function join(activity, session) {
    if (!activity || !activity.id) {
        return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '活动不存在' } });
    }
    const ENDED_ERROR = { data: null, error: { code: 'ENDED', message: '活动已出发，停止报名' } };
    const CANCELLED_ERROR = { data: null, error: { code: 'CANCELLED', message: '活动已取消，无法报名' } };
    // ended 与 cancelled 都必须拦：已取消的活动如果还能报名，
    // 会写进名单却永远不结算，用户的「待参加」永远不清零。
    if (activity.status === 'ended') return Promise.resolve(ENDED_ERROR);
    if (activity.status === 'cancelled') return Promise.resolve(CANCELLED_ERROR);

    // 二次校验：传入的 activity 可能是结束前缓存的旧对象，重新读一次最新状态与人数。
    return getById(activity.id).then(fresh => {
        if (fresh.error) return { data: null, error: fresh.error };
        if (!fresh.data) return { data: null, error: { code: 'NOT_FOUND', message: '活动不存在' } };
        if (fresh.data.status === 'ended') return ENDED_ERROR;
        if (fresh.data.status === 'cancelled') return CANCELLED_ERROR;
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
        // 等落库完成再报成功：弱网下 create 尚未写成就返回成功的话，
        // 一旦 loadDetail 重拉名单缓存，刚报名的自己会被云端旧数据覆盖成"报名丢失"。
        return riderRecords.addJoiner(rideId, current, {
            id: userId,
            name: user.name || '摩友',
            avatarUrl: user.avatarUrl || '',
        }).then(ok => ok
            ? { data: current, error: null }
            : { data: null, error: { code: 'JOIN_WRITE_FAILED', message: '报名未成功，请重试' } });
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

// 发起人修改目的地位置（名称 + 地址 + 经纬度）。只有发起人可操作，真实云端由 RLS 兜底。
// dest: { point, address, lat, lng }；手动填写时无坐标，传 null 清空旧坐标。
function updateDestination(activity, session, dest) {
    if (!activity || !activity.id) {
        return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '活动不存在' } });
    }
    const user = session && session.user ? session.user : {};
    const uid = user.id ? String(user.id) : '';
    if (!uid) {
        return Promise.resolve({ data: null, error: { code: 'NO_SESSION', message: '请先登录' } });
    }
    if (activity.ownerId && activity.ownerId !== uid) {
        return Promise.resolve({ data: null, error: { code: 'NO_PERMISSION', message: '只有发起人可以修改目的地' } });
    }
    const d = dest && typeof dest === 'object' ? dest : {};
    return access.update(activity.id, {
        destinationPoint: typeof d.point === 'string' ? d.point.trim() : '',
        destinationAddress: typeof d.address === 'string' ? d.address.trim() : '',
        destinationLat: d.lat === undefined ? null : d.lat,
        destinationLng: d.lng === undefined ? null : d.lng,
    });
}

// 兼容别名：老调用方若仍引用 updateRoute，等价于修改目的地。
const updateRoute = updateDestination;

// 发起人延迟出发：把出发时间往后推 minutes 分钟，累加延迟次数。
// 只有发起人可操作（RLS 也保证）。返回更新后的活动。
function delayDeparture(activity, session, minutes) {
    if (!activity || !activity.id) {
        return Promise.resolve({ data: null, error: { code: 'INVALID_ID', message: '活动不存在' } });
    }
    if (activity.status === 'ended') {
        return Promise.resolve({ data: null, error: { code: 'ENDED', message: '活动已出发' } });
    }
    if (activity.status === 'cancelled') {
        return Promise.resolve({ data: null, error: { code: 'CANCELLED', message: '活动已取消' } });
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
    // 已取消的活动绝不能再走一遍出发结算：否则会把 status 从 cancelled 改回 ended，
    // 并给一场「取消时承诺不计违约」的活动产出一批违约记录。
    if (activity.status === 'cancelled') {
        return Promise.resolve({ data: null, error: { code: 'CANCELLED', message: '活动已取消，无需出发' } });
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
            // 结算只用本场名单：拉「本场最新」即可，不必把全部活动的报名记录整表拉一遍。
            await Promise.all([
                checkinStore.load(activity.id),
                riderRecords.loadForRide(activity.id),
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
// 走 light：我的页不需要成员头像快照。
function listMine(ownerId) {
    return listAll({ light: true }).then(result => {
        if (result.error) return { data: null, error: result.error };
        const rows = Array.isArray(result.data) ? result.data : [];
        const mine = ownerId ? rows.filter(item => item.ownerId === String(ownerId)) : [];
        return { data: mine, error: null };
    });
}

// 我已参加的活动：我报名过的 + 我发起的（发起人天然参加），按 id 去重。
// 报名关系来自云端名单：扫描每个活动的成员，判断当前用户是否在其中。
// 走 light：我的页只列标题/日期/人数，不需要成员头像快照。
function listJoined(userId) {
    return listAll({ light: true }).then(result => {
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
    updateDestination,
    updateRoute,
    remove,
    listMine,
    listJoined,
    isJoined,
};
