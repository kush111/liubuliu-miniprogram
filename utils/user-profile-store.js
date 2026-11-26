// 溜车资料数据层（云端版）：性别、车型、照片存云端 user_profiles 表。
// 所有人可读（查看溜车资料），仅 owner 可写；owner_id 由服务端 DEFAULT auth.uid() 决定。
// 性别在注册时勾选一次，写入即锁定，之后不可更改（gender_locked 字段）。
//
// 读写模型：页面同步 get() 读内存缓存用于渲染；页面加载时 await load()/loadMany()
// 从云端拉取最新资料填充缓存；写操作同步更新缓存即时反馈 + 异步持久化到云端。

const { cloud, cloudReady } = require('./cloud');
const { createTableAccess } = require('./workbuddy-data-access');
const avatarUtil = require('./avatar-util');

const TABLE = 'user_profiles';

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

// photos 列是 jsonb，但历史写入用 JSON.stringify 塞进去，库里实际存的是
// 「JSON 字符串」（jsonb_typeof = 'string'），读出来形如 "[{\"id\":...}]"，
// 要解两次才能拿到数组；新写入已改为直接存数组，这里两种形态都兼容。
function parsePhotosColumn(value) {
    let v = value;
    for (let i = 0; i < 3; i++) {
        if (Array.isArray(v)) return v;
        if (typeof v !== 'string') return [];
        try { v = JSON.parse(v); } catch (e) { return []; }
    }
    return Array.isArray(v) ? v : [];
}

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
        recordsPublic: true,
    };
}

const LIGHT_COLUMNS = ['id', 'owner_id', 'nickname', 'avatar_url', 'gender', 'gender_locked', 'bike_model', 'created_at', 'records_public'];

// 照片墙是大字段（存 base64，全表 337KB），只有资料页自己要看。
// 日常渲染（首页卡片头像、详情成员、我的页）一律走 LIGHT_COLUMNS，
// 资料页再单独用 loadPhotos 按用户拉这份重字段。
const PHOTO_COLUMNS = ['owner_id', 'photos'];

const access = cloudReady ? createTableAccess(cloud, {
    table: TABLE,
    columns: LIGHT_COLUMNS,
    toRow(patch) {
        const row = {};
        if (patch.nickname !== undefined) row.nickname = String(patch.nickname || '');
        if (patch.avatarUrl !== undefined) row.avatar_url = String(patch.avatarUrl || '');
        if (patch.gender !== undefined) row.gender = patch.gender;
        // setGender()/get()/fromRow() 全程用驼峰 genderLocked，这里两种键名都认，
        // 否则 gender_locked 永远写不进云端（性别锁定失效）。
        const lockedVal = patch.gender_locked !== undefined ? patch.gender_locked : patch.genderLocked;
        if (lockedVal !== undefined) row.gender_locked = !!lockedVal;
        if (patch.bikeModels !== undefined) row.bike_model = JSON.stringify(normalizeBikeModels(patch.bikeModels));
        // 直接写数组：列本身是 jsonb，再 stringify 会存成「JSON 字符串」，读取要多解析一层
        if (patch.photos !== undefined) row.photos = Array.isArray(patch.photos) ? patch.photos : [];
        if (patch.recordsPublic !== undefined) row.records_public = !!patch.recordsPublic;
        return row;
    },
    fromRow(row) {
        const photos = persistentPhotosOnly(parsePhotosColumn(row.photos));
        return {
            id: row.id,
            ownerId: row.owner_id ? String(row.owner_id) : '',
            nickname: row.nickname || '',
            // 头像统一清洗：历史数据里可能残留 http://tmp/ 这类临时路径，读出来一律当空
            avatarUrl: avatarUtil.normalizeImageUrl(row.avatar_url),
            gender: normalizeGender(row.gender),
            genderLocked: row.gender_locked === true,
            bikeModels: parseBikeModels(row.bike_model),
            photos,
            // 老数据字段缺失/null 一律按公开处理（默认公开）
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
// 判定逻辑统一收敛到 utils/avatar-util，写库与读库用同一套口径，避免再出现误判。
function isUsableAvatar(value) {
    return avatarUtil.isPersistentImage(value);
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

// 从云端加载单个用户资料到缓存（轻量列：不含照片墙）。
async function load(userId) {
    const key = String(userId || '');
    if (!key || !access) return cache[key] || emptyProfile(key);
    const prev = cache[key];
    const result = await access.listWhere('owner_id', key, { columns: LIGHT_COLUMNS });
    const rows = (result && !result.error && Array.isArray(result.data)) ? result.data : [];
    const found = rows[0];
    const profile = Object.assign({}, found || prev || emptyProfile(key));
    // 轻量列拿不到照片墙：保留上一轮已加载的内容，不要用空数组把它冲掉。
    if (prev) {
        if (Array.isArray(prev.photos)) profile.photos = prev.photos;
    }
    // 云端头像为空/失效时，保留列表快照种进来的可用头像（不覆盖云端有效的新头像）。
    if (!isUsableAvatar(profile.avatarUrl) && prev && isUsableAvatar(prev.avatarUrl)) {
        profile.avatarUrl = prev.avatarUrl;
    }
    cache[key] = profile;
    return profile;
}

// 判断某 uid 在云端是否已有注册资料（用于冷启动静默登录区分老用户/新用户）。
// 判据：user_profiles 表存在 owner_id=uid 的行。老用户即便删了小程序、本地标记清空，
// 云端这行仍在（openid 生成的 uid 稳定），据此仍能识别为已注册、自动恢复登录。
// 返回 true/false；顺带把云端资料种进缓存，供恢复后的首屏直接渲染。
async function hasCloudProfile(userId) {
    const key = String(userId || '');
    if (!key || !access) return false;
    const result = await access.listWhere('owner_id', key, { columns: LIGHT_COLUMNS });
    const rows = (result && !result.error && Array.isArray(result.data)) ? result.data : [];
    if (rows.length === 0) return false;
    const prev = cache[key];
    const profile = Object.assign({}, rows[0]);
    if (prev && Array.isArray(prev.photos)) profile.photos = prev.photos;
    if (!isUsableAvatar(profile.avatarUrl) && prev && isUsableAvatar(prev.avatarUrl)) {
        profile.avatarUrl = prev.avatarUrl;
    }
    cache[key] = profile;
    return true;
}

// 一次拉全部用户的轻量资料并写进缓存。
// 卡片头像/昵称按 userId 同步读取，所以不需要「先拿到成员 id 再查资料」——
// 可以和活动列表并行发起，把两轮往返压成一轮。
async function loadAll() {
    if (!access) return;
    const result = await access.listSelect(LIGHT_COLUMNS);
    if (result.error || !Array.isArray(result.data)) return;
    result.data.forEach(found => {
        const key = found.ownerId ? String(found.ownerId) : '';
        if (!key) return;
        const prev = cache[key];
        const merged = Object.assign({}, prev || {}, found);
        // 轻量列不含照片墙，保留已加载的那份
        if (prev) {
            if (Array.isArray(prev.photos)) merged.photos = prev.photos;
        }
        if (!isUsableAvatar(merged.avatarUrl) && prev && isUsableAvatar(prev.avatarUrl)) {
            merged.avatarUrl = prev.avatarUrl;
        }
        cache[key] = merged;
    });
}

// 批量加载（详情页一次拉全部成员资料）。
async function loadMany(userIds) {
    await loadAll();
}

// 资料页专用：单独拉某个用户的照片墙（重字段，只在真的要展示时拉）。
async function loadPhotos(userId) {
    const key = String(userId || '');
    if (!key || !access) return cache[key] || emptyProfile(key);
    const result = await access.listWhere('owner_id', key, { columns: PHOTO_COLUMNS });
    if (result.error || !Array.isArray(result.data) || result.data.length === 0) {
        return cache[key] || emptyProfile(key);
    }
    const row = result.data[0];
    const prev = cache[key] || emptyProfile(key);
    const merged = Object.assign({}, prev, {
        photos: persistentPhotosOnly(parsePhotosColumn(row.photos)),
    });
    cache[key] = merged;
    return merged;
}

// 同步读取（页面渲染用）。首次未加载时返回默认资料。
function get(userId) {
    const key = String(userId || '');
    return cache[key] || emptyProfile(key);
}

// 写入成功后的缓存合并：以「当前缓存 + 本次提交的字段」为准。
// 回读用的是轻量列（不含 photos），只能从它取 id ——
// 若用回读结果覆盖，已加载的照片会被空数组冲掉。
function mergePersisted(key, fields, row) {
    const current = cache[key] || emptyProfile(key);
    const merged = Object.assign({}, current, fields);
    if (row && row.id !== undefined) merged.id = row.id;
    cache[key] = merged;
}

// 持久化：第二个参数是「本次要写的字段」（可带 id 决定 update/create），不是完整资料。
// 绝不能传完整 profile —— photos 不在日常读取的轻量列里，没进过资料页时缓存里是空数组，
// 全量写会把云端已有的照片清成空（照片墙、昵称头像等任何一次小改动都会触发）。
function persist(userId, fields) {
    if (!access) return Promise.resolve({ data: fields, error: null });
    const key = String(userId || '');
    if (fields.id) {
        return access.update(fields.id, fields).then(result => {
            if (result && result.data) mergePersisted(key, fields, result.data);
            return result;
        });
    }
    return access.create(fields).then(result => {
        if (result && result.data) mergePersisted(key, fields, result.data);
        return result;
    });
}

async function setGender(userId, gender) {
    const value = normalizeGender(gender);
    const profile = get(userId);
    if (!value) return { ok: false, reason: 'invalid', gender: profile.gender };
    if (profile.genderLocked) return { ok: false, reason: 'locked', gender: profile.gender };
    cache[String(userId)] = Object.assign({}, profile, { gender: value, genderLocked: true });
    // 只写性别两列，不碰照片等未加载字段
    persist(userId, { id: profile.id, gender: value, genderLocked: true });
    return { ok: true, reason: '', gender: value };
}

async function isGenderEditable(userId) {
    return get(userId).genderLocked !== true;
}

// 车型多选：一次写入完整数组，返回 Promise 便于页面等待云端完成后提示。
function setBikeModels(userId, models) {
    const list = normalizeBikeModels(models);
    const profile = get(userId);
    cache[String(userId)] = Object.assign({}, profile, { bikeModels: list });
    return persist(userId, { id: profile.id, bikeModels: list });
}

// 履约明细是否对外公开：先改缓存即时反馈，再异步持久化到云端。
function setRecordsPublic(userId, value) {
    const flag = !!value;
    const profile = get(userId);
    cache[String(userId)] = Object.assign({}, profile, { recordsPublic: flag });
    return persist(userId, { id: profile.id, recordsPublic: flag });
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
    // 头像：只接受可跨设备显示的地址，微信临时路径（http://tmp/、wxfile://）不写库，
    // 否则换设备/重启后就是裂图。''
    if (info && isUsableAvatar(info.avatarUrl)) {
        partial.avatarUrl = info.avatarUrl;
    } else if (info && info.avatarUrl === '') {
        partial.avatarUrl = '';
    }
    const profile = get(userId);
    cache[String(userId)] = Object.assign({}, profile, partial);
    // 只提交昵称/头像：partial 之外的列（尤其 photos）一律不碰
    return persist(userId, Object.assign({ id: profile.id }, partial));
}

// 照片统一以 data URI（base64）持久化到云端，保证跨设备/重启后仍可显示。
// 微信 chooseMedia 返回的 tempFilePath（wxfile://tmp_...）只在本次会话有效，
// 不能直接存云端当持久地址。调用方需先把图片读成 base64 再传入。
function isPersistentPhotoPath(path) {
    // 与头像同一套严格口径：http(s)://tmp/ 是微信临时域名，不能当持久地址
    return avatarUtil.isPersistentImage(path);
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
    const nextPhotos = added.concat(photos);
    cache[String(userId)] = Object.assign({}, profile, { photos: nextPhotos });
    // 只提交 photos 列：这是唯一要改的字段
    return persist(userId, { id: profile.id, photos: nextPhotos });
}

function addPhoto(userId, path) {
    return addPhotos(userId, [path]);
}

function removePhoto(userId, id) {
    const profile = get(userId);
    const photos = (profile.photos || []).filter(p => String(p.id) !== String(id));
    cache[String(userId)] = Object.assign({}, profile, { photos });
    return persist(userId, { id: profile.id, photos });
}

function clearCache() {
    Object.keys(cache).forEach(k => delete cache[k]);
}

module.exports = {
    load,
    hasCloudProfile,
    loadAll,
    loadMany,
    loadPhotos,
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
    clearCache,
};
