// 诊断：从详情页成员列表点头像进他人资料页，头像为何丢失。
// mock 云 SDK + wx + Page/getApp，加载真实 profile.js 跑 onLoad → load，打印每一步。
'use strict';
const path = require('path');
const Module = require('module');
const ROOT = path.resolve(__dirname, '..');

// ---- 内存库 ----
const TABLES = { user_profiles: [], ride_joiners: [], departed: [], rides: [] };
let SEQ = 200;
function rows(n) { return TABLES[n] || (TABLES[n] = []); }
function makeQuery(name) {
    const q = {
        _op: 'list', _filters: [], _patch: null,
        select() { return q; }, order() { return q; }, eq() { return q; },
        insert(r) { q._op = 'insert'; q._patch = r; return q; },
        update(r) { q._op = 'update'; q._patch = r; return q; },
        delete() { q._op = 'delete'; return q; },
        then(res) {
            return Promise.resolve().then(() => {
                const all = rows(name).map(r => Object.assign({}, r));
                let out;
                if (q._op === 'insert') {
                    const row = Object.assign({}, q._patch, { id: ++SEQ, owner_id: q._patch.owner_id || 'me' });
                    rows(name).push(row); out = [Object.assign({}, row)];
                } else if (q._op === 'update') {
                    const hit = rows(name).filter(r => q._filters.every(([c, v]) => String(r[c]) === String(v)));
                    hit.forEach(r => Object.assign(r, q._patch)); out = hit.map(r => Object.assign({}, r));
                } else {
                    out = all.filter(r => q._filters.every(([c, v]) => String(r[c]) === String(v)));
                }
                return { data: out, error: null };
            }).then(res);
        },
    };
    return q;
}
const CLOUD = { database: { from: makeQuery }, auth: { getSession() { return Promise.resolve({ session: null, error: null }); } } };

// ---- mock require / globals ----
const origLoad = Module._load;
Module._load = function (request) {
    if (request === '@tencent-ai/workbuddy-cloud-sdk/miniprogram') return { createMiniProgramWorkBuddyCloud: () => CLOUD };
    return origLoad.apply(this, arguments);
};
const storage = {};
global.wx = {
    getStorageSync: k => storage[k], setStorageSync: (k, v) => storage[k] = v, removeStorageSync: k => delete storage[k],
    showToast() {}, showLoading() {}, hideLoading() {}, navigateTo() {}, showModal() {},
};
const HINTS = {};
global.getApp = () => ({
    globalData: { memberAvatarHints: HINTS },
    ensureSession: () => Promise.resolve({ session: { user: { id: 'wx:ME', name: '我' } } }),
});
let pageCfg = null;
global.Page = cfg => { pageCfg = cfg; };
global.Component = cfg => { pageCfg = cfg; };

// ---- 云端同构数据：B 在 user_profiles 里头像为空，但报名快照里有 base64 ----
const B = 'wx:oopQaxkG-NJbojWFD9hrKokMdx9g'; // 大大大西瓜
const BASE64 = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAA==';
TABLES.user_profiles.push({ id: 4, owner_id: B, nickname: '', avatar_url: '', gender: '' });
TABLES.ride_joiners.push({ id: 16, owner_id: B, user_name: '大大大西瓜', avatar_url: BASE64 });

// ---- 加载真实 profile.js ----
require(path.join(ROOT, 'pages/profile/profile.js'));
const profileStore = require(path.join(ROOT, 'utils/user-profile-store.js'));

function makeCtx() {
    // ctx.data 自引用 ctx：this.data.xxx 与 this.xxx 都可读，setData 合并到 ctx
    const ctx = {};
    Object.keys(pageCfg).forEach(k => {
        if (typeof pageCfg[k] === 'function') ctx[k] = pageCfg[k];
    });
    Object.assign(ctx, pageCfg.data);
    ctx.setData = function (patch) { Object.assign(this, patch); };
    ctx.data = ctx;
    return ctx;
}

(async () => {
    console.log('=== CASE 1: 正常路径 —— openMember 写入 hint ===');
    // 模拟详情页 openMember 写 hint（真实逻辑：hints[memberId] = member.avatarUrl）
    HINTS[B] = BASE64;
    console.log('写入 hint key=', B, '有值=', !!HINTS[B]);

    const ctx = makeCtx();
    await pageCfg.onLoad.call(ctx, { id: encodeURIComponent(B), name: encodeURIComponent('大大大西瓜') });
    await new Promise(r => setTimeout(r, 50));

    const cloudProfile = profileStore.get(B);
    console.log('资料页 userId      =', ctx.userId);
    console.log('云端 profile.avatarUrl =', JSON.stringify(cloudProfile.avatarUrl));
    console.log('hint[userId]       =', HINTS[ctx.userId] ? '有值(' + HINTS[ctx.userId].slice(0, 30) + ')' : '空');
    console.log('最终 avatarUrl     =', ctx.avatarUrl ? '有值(' + String(ctx.avatarUrl).slice(0, 30) + ')' : '空 → 显示文字占位');
    console.log('');

    console.log('=== CASE 2: 云端 avatar_url 是失效临时路径（http://tmp/） ===');
    const B2 = 'wx:TEST_TMP';
    TABLES.user_profiles.push({ id: 99, owner_id: B2, nickname: '临时头像用户', avatar_url: 'http://tmp/dCdCsVKBDxxxxxxxx', gender: '' });
    HINTS[B2] = BASE64; // 报名快照里是好头像
    const ctx2 = makeCtx();
    await pageCfg.onLoad.call(ctx2, { id: encodeURIComponent(B2), name: 'tmp用户' });
    await new Promise(r => setTimeout(r, 50));
    console.log('云端 profile.avatarUrl =', JSON.stringify(profileStore.get(B2).avatarUrl));
    console.log('hint 有值 =', !!HINTS[B2]);
    console.log('最终 avatarUrl =', String(ctx2.avatarUrl).slice(0, 40));
    const ok2 = profileStore.isUsableAvatar(ctx2.avatarUrl) && String(ctx2.avatarUrl).indexOf('data:image') === 0;
    console.log(ok2 ? 'PASS 坏路径被过滤，回退到好头像' : 'FAIL 坏路径仍挡路');

    console.log('');
    console.log('=== CASE 3: globalData hint 丢失，仅靠资料层 seed 兜底 ===');
    const B3 = 'wx:SEED_ONLY';
    TABLES.user_profiles.push({ id: 98, owner_id: B3, nickname: '仅种子', avatar_url: '', gender: '' });
    profileStore.seedAvatar(B3, BASE64); // 模拟列表点头像时种入
    delete HINTS[B3]; // globalData 丢失
    const ctx3 = makeCtx();
    await pageCfg.onLoad.call(ctx3, { id: encodeURIComponent(B3), name: '种子用户' });
    await new Promise(r => setTimeout(r, 50));
    console.log('hint 有值 =', !!HINTS[B3], '/ seed 已种 =', profileStore.isUsableAvatar(profileStore.get(B3).avatarUrl));
    console.log('最终 avatarUrl =', String(ctx3.avatarUrl).slice(0, 40));
    const ok3 = profileStore.isUsableAvatar(ctx3.avatarUrl);
    console.log(ok3 ? 'PASS 仅靠资料层种子也能显示' : 'FAIL 种子兜底失效');

    const allOk = ok2 && ok3;
    console.log('\n' + (allOk ? 'ALL_DIAG_OK' : 'DIAG_FAIL'));
    process.exit(allOk ? 0 : 1);
})().catch(e => console.error('DIAG ERROR', e));
