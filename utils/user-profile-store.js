// 溜车资料数据层（云端版）：性别、车型、照片、历史评价存云端 user_profiles 表。
// 所有人可读（查看溜车资料），仅 owner 可写；owner_id 由服务端 DEFAULT auth.uid() 决定。
// 性别在注册时勾选一次，写入即锁定，之后不可更改（gender_locked 字段）。
//
// 读写模型：页面同步 get() 读内存缓存用于渲染；页面加载时 await load()/loadMany()
// 从云端拉取最新资料填充缓存；写操作同步更新缓存即时反馈 + 异步持久化到云端。

const { cloud, cloudReady } = require('./cloud');
const { createTableAccess } = require('./workbuddy-data-access');

const TABLE = 'user_profiles';
const COLUMNS = ['id', 'owner_id', 'nickname', 'avatar_url', 'gender', 'gender_locked', 'bike_model', 'photos', 'reviews', 'created_at', 'records_public'];

function normalizeGender(value) {
    return value === '男' || value === '女' ? value : '';
}
const GENDER_SYMBOLS = { '男': '♂', '女': '♀' };
function genderSymbol(gender) {
    return GENDER_SYMBOLS[gender] || '';
}

// 车型支持多选：云端 bike_model 列存 JSON 数组字符串。
// 兼容旧数据：单个型号字符串 -> [字符串]；去重、去空、限长。
function normalizeBikeModels(value) {
    const list = Array.isArray(value) ? value : [];
    const seen = {};
    const out = [];
    list.forEach(function (item) {
        const s = String(item == null ? '' : item).trim().slice(0, 40);
        if (!s || seen[s]) return;
        seen[s] = true;
        out.push(s);
    });
    return out.slice(0, 8);
}
function parseBikeModels(value) {
    if (Array.isArray(value)) return normalizeBikeModels(value);
    if (typeof value === 'string' && value.trim()) {
        const s = value.trim();
        if (s.charAt(0) === '[') {
            try {
                const arr = JSON.parse(s);
                if (Array.isArray(arr)) return normalizeBikeModels(arr);
            } catch (e) { /* 非 JSON，按单型号处理 */ }
        }
        return normalizeBikeModels([s]);
    }
    return [];
}
function averageStars(profile) {
    const reviews = profile && Array.isArray(profile.reviews) ? profile.reviews : [];
    if (reviews.length === 0) return 0;
    const sum = reviews.reduce((acc, r) => acc + (Number(r.stars) || 0), 0);
    return Math.round((sum / reviews.length) * 10) / 10;
}
function newId() {
    return 'x_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
}

// 只保留可跨设备显示的照片：base64 data URI 或网络地址。
// 过滤掉历史遗留的 wxfile://tmp_... 临时路径（重启/换设备即失效，会显示裂图）。
function persistentPhotosOnly(list) {
    if (!Array.isArray(list)) return [];
    return list.filter(p => p && isPersistentPhotoPath(p.path));
}

// 演示摩友兜底资料（云端无这些用户时，详情页仍能展示示例车型/性别）。
const DEMO_PROFILES = {
    demo_rider_zhang: { gender: '男', bikeModels: ['川崎 Ninja400'] },
    demo_rider_jie: { gender: '女', bikeModels: ['雅马哈 YZF-R3'] },
    demo_rider_li: { gender: '男', bikeModels: ['本田 CB500X'] },
};

function emptyProfile(userId) {
    const demo = DEMO_PROFILES[userId];
    return {
        id: '',
        ownerId: String(userId || ''),
        nickname: '',
        avatarUrl: '',
        gender: demo ? demo.gender : '',
        genderLocked: !!(demo && demo.gender),
        bikeModels: demo ? demo.bikeModels.slice() : [],
        photos: [],
        reviews: [],
        recordsPublic: true,
    };
}

const access = cloudReady ? createTableAccess(cloud, {
    table: TABLE,
    columns: COLUMNS,
    toRow(patch) {
        const row = {};
        if (patch.nickname !== undefined) row.nickname = String(patch.nickname || '');
        if (patch.avatarUrl !== undefined) row.avatar_url = String(patch.avatarUrl || '');
        if (patch.gender !== undefined) row.gender = patch.gender;
        if (patch.gender_locked !== undefined) row.gender_locked = !!patch.gender_locked;
        if (patch.bikeModels !== undefined) row.bike_model = JSON.stringify(normalizeBikeModels(patch.bikeModels));
        if (patch.photos !== undefined) row.photos = JSON.stringify(patch.photos || []);
        if (patch.reviews !== undefined) row.reviews = JSON.stringify(patch.reviews || []);
        if (patch.recordsPublic !== undefined) row.records_public = !!patch.recordsPublic;
        return row;
    },
    fromRow(row) {
        let photos = [], reviews = [];
        try { photos = typeof row.photos === 'string' ? JSON.parse(row.photos) : (Array.isArray(row.photos) ? row.photos : []); } catch (e) { photos = []; }
        photos = persistentPhotosOnly(photos);
        try { reviews = typeof row.reviews === 'string' ? JSON.parse(row.reviews) : (Array.isArray(row.reviews) ? row.reviews : []); } catch (e) { reviews = []; }
        return {
            id: row.id,
            ownerId: row.owner_id ? String(row.owner_id) : '',
            nickname: row.nickname || '',
            avatarUrl: row.avatar_url || '',
            gender: normalizeGender(row.gender),
            genderLocked: row.gender_locked === true,
            bikeModels: parseBikeModels(row.bike_model),
            photos, reviews,
            // 老数据字段缺失/null 一律按公开处理
            recordsPublic: row.records_public !== false,
        };
    },
}) : null;

const cache = {};

function fromCloudRow(row) {
    return row;
}

// 可用头像：data URI 或网络地址；排除微信临时路径（wxfile:// / http(s)://tmp/）。
// 这类临时路径跨页面/重启即失效，显示出来就是裂图或空白，等价于"没有头像"。
// 注意 isPersistentPhotoPath 的正则会把 http://tmp/ 误判为持久地址，故这里单独严格判定。
function isUsableAvatar(value) {
    if (typeof value !== 'string' || !value) return false;
    if (/^(wxfile:\/\/|https?:\/\/tmp\/)/i.test(value)) return false;
    return /^(data:image\/|https?:\/\/)/i.test(value);
}

// 把列表快照里已解析出的头像种进本地缓存（只写内存，不写云端）。
// 场景：从活动成员列表点头像进他人资料页，云端 user_profiles 尚无头像，
// 但报名快照里有可用的 base64 —— 用它兜底，避免资料页只显示文字占位。
// 只在当前缓存头像不可用时种入，不覆盖本人刚从云端读到的新头像。
function seedAvatar(userId, avatarUrl) {
    const key = String(userId || '');
    if (!key || !isUsableAvatar(avatarUrl)) return;
    const cur = cache[key] || (cache[key] = emptyProfile(key));
    if (!isUsableAvatar(cur.avatarUrl)) cur.avatarUrl = avatarUrl;
}

// 从云端加载单个用户资料到缓存。
async function load(userId) {
    const key = String(userId || '');
    if (!key || !access) return cache[key] || emptyProfile(key);
    const prev = cache[key];
    const result = await access.list();
    const rows = (result && !result.error && Array.isArray(result.data)) ? result.data : [];
    const found = rows.filter(r => r.ownerId === key)[0];
    const profile = found || prev || emptyProfile(key);
    // 云端头像为空/失效时，保留列表快照种进来的可用头像（不覆盖云端有效的新头像）。
    if (!isUsableAvatar(profile.avatarUrl) && prev && isUsableAvatar(prev.avatarUrl)) {
        profile.avatarUrl = prev.avatarUrl;
    }
    cache[key] = profile;
    return profile;
}

// 批量加载（详情页一次拉全部成员资料）。
async function loadMany(userIds) {
    if (!access) return;
    const result = await access.list();
    if (result.error || !Array.isArray(result.data)) return;
    const rows = result.data;
    (userIds || []).forEach(uid => {
        const key = String(uid);
        const found = rows.filter(r => r.ownerId === key)[0];
        if (!found) return;
        const prev = cache[key];
        if (!isUsableAvatar(found.avatarUrl) && prev && isUsableAvatar(prev.avatarUrl)) {
            found.avatarUrl = prev.avatarUrl;
        }
        cache[key] = found;
    });
}

// 同步读取（页面渲染用）。首次未加载时返回默认资料。
function get(userId) {
    const key = String(userId || '');
    return cache[key] || emptyProfile(key);
}

// 持久化某个用户资料：有 id 走 update，无 id 走 create（服务端填 owner_id）。
function persist(userId, profile) {
    if (!access) return Promise.resolve({ data: profile, error: null });
    const key = String(userId || '');
    if (profile.id) {
        return access.update(profile.id, profile).then(result => {
            if (result && result.data) cache[key] = Object.assign({}, profile, result.data);
            return result;
        });
    }
    return access.create(profile).then(result => {
        if (result && result.data) cache[key] = Object.assign({}, profile, result.data);
        return result;
    });
}

async function setGender(userId, gender) {
    const value = normalizeGender(gender);
    const profile = get(userId);
    if (!value) return { ok: false, reason: 'invalid', gender: profile.gender };
    if (profile.genderLocked) return { ok: false, reason: 'locked', gender: profile.gender };
    const next = Object.assign({}, profile, { gender: value, genderLocked: true });
    cache[String(userId)] = next;
    persist(userId, next);
    return { ok: true, reason: '', gender: value };
}

async function isGenderEditable(userId) {
    return get(userId).genderLocked !== true;
}

function patch(userId, partial) {
    const profile = get(userId);
    const next = Object.assign({}, profile, partial);
    cache[String(userId)] = next;
    persist(userId, next);
    return next;
}

// 车型多选：一次写入完整数组，返回 Promise 便于页面等待云端完成后提示。
function setBikeModels(userId, models) {
    const list = normalizeBikeModels(models);
    cache[String(userId)] = Object.assign({}, get(userId), { bikeModels: list });
    return persist(userId, cache[String(userId)]);
}

// 履约明细是否对外公开：先改缓存即时反馈，再异步持久化到云端。
function setRecordsPublic(userId, value) {
    const flag = !!value;
    cache[String(userId)] = Object.assign({}, get(userId), { recordsPublic: flag });
    return persist(userId, cache[String(userId)]);
}

// 兼容旧调用：单个型号 -> 数组（保留旧数据里已有的其它车型）。
function setBikeModel(userId, model) {
    const value = typeof model === 'string' ? model.trim() : '';
    const current = get(userId);
    const list = value ? (current.bikeModels || []).concat([value]) : [];
    return setBikeModels(userId, list);
}

// 更新昵称/头像（可跨设备显示）。头像必须是 data URI 或网络地址，临时路径会被忽略。
// 返回 Promise，resolve 时云端写入已完成，页面据此提示成功并刷新。
function setProfileInfo(userId, info) {
    const partial = {};
    if (info && typeof info.nickname === 'string') {
        partial.nickname = info.nickname.trim().slice(0, 30);
    }
    if (info && isPersistentPhotoPath(info.avatarUrl)) {
        partial.avatarUrl = info.avatarUrl;
    } else if (info && info.avatarUrl === '') {
        partial.avatarUrl = '';
    }
    const profile = get(userId);
    cache[String(userId)] = Object.assign({}, profile, partial);
    return persist(userId, cache[String(userId)]);
}

// 照片统一以 data URI（base64）持久化到云端，保证跨设备/重启后仍可显示。
// 微信 chooseMedia 返回的 tempFilePath（wxfile://tmp_...）只在本次会话有效，
// 不能直接存云端当持久地址。调用方需先把图片读成 base64 再传入。
function isPersistentPhotoPath(path) {
    return typeof path === 'string' && /^(data:image\/|https?:\/\/)/.test(path);
}

// 批量添加照片：一次读到全部 base64 后写入，避免多张图并发 persist 相互覆盖。
// 返回 Promise，resolve 时云端写入已完成，页面据此提示成功。
function addPhotos(userId, paths) {
    const valid = (Array.isArray(paths) ? paths : [paths])
        .filter(isPersistentPhotoPath);
    if (valid.length === 0) return Promise.resolve({ error: { message: '没有可用的图片' } });
    const profile = get(userId);
    const photos = Array.isArray(profile.photos) ? profile.photos.slice() : [];
    const added = valid.map(path => ({ id: newId(), type: 'image', path }));
    // 新照片置顶
    cache[String(userId)] = Object.assign({}, profile, { photos: added.concat(photos) });
    return persist(userId, cache[String(userId)]);
}

function addPhoto(userId, path) {
    return addPhotos(userId, [path]);
}

function removePhoto(userId, id) {
    const profile = get(userId);
    const photos = (profile.photos || []).filter(p => String(p.id) !== String(id));
    cache[String(userId)] = Object.assign({}, profile, { photos });
    return persist(userId, cache[String(userId)]);
}

function addReview(userId, review) {
    const profile = get(userId);
    const reviews = Array.isArray(profile.reviews) ? profile.reviews.slice() : [];
    reviews.unshift({
        id: newId(),
        reviewerId: review && review.reviewerId ? String(review.reviewerId) : '',
        reviewer: review && review.reviewer ? review.reviewer : '匿名摩友',
        stars: review && review.stars ? review.stars : 5,
        text: review && review.text ? review.text : '',
        date: new Date().toISOString().slice(0, 10),
    });
    return patch(userId, { reviews });
}

// 判断 reviewerId 是否已评价过 targetUserId（用于"待评价"过滤与防重复评价）。
function hasReviewed(targetUserId, reviewerId) {
    const profile = get(targetUserId);
    const reviews = Array.isArray(profile.reviews) ? profile.reviews : [];
    const me = String(reviewerId || '');
    if (!me) return false;
    return reviews.some(r => String(r.reviewerId || '') === me);
}

function clearCache() {
    Object.keys(cache).forEach(k => delete cache[k]);
}

module.exports = {
    load,
    loadMany,
    get,
    seedAvatar,
    isUsableAvatar,
    setGender,
    isGenderEditable,
    genderSymbol,
    setBikeModel,
    setBikeModels,
    setRecordsPublic,
    normalizeBikeModels,
    setProfileInfo,
    addPhoto,
    addPhotos,
    removePhoto,
    addReview,
    hasReviewed,
    averageStars,
    clearCache,
};
