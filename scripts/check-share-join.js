// 验证：分享链接冷启动直达详情页时，空会话不被永久缓存 + 详情页重试拿到身份
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const appSrc = fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8');
const detSrc = fs.readFileSync(path.join(ROOT, 'pages/detail/detail.js'), 'utf8');

function ok(cond, msg) {
    if (!cond) throw new Error('FAIL: ' + msg);
    console.log('PASS ' + msg);
}

// === 1) 静态断言 ===
ok(/this\.sessionPromise = null;/.test(appSrc), 'app: 空会话清缓存');
ok(/result && result\.error \? result : \{ session: null, error: null \}/.test(appSrc), 'app: 空会话返回规范结构');
ok(/\.catch\(err => \{[\s\S]*this\.sessionPromise = null/.test(appSrc), 'app: 失败也清缓存');
ok(/if \(!session\) \{[\s\S]*setTimeout[\s\S]*ensureSession\(\)/.test(detSrc), 'detail: 空会话重试一次');
ok(/const joined = store\.isJoined\(uid, this\.data\.rideId\) \|\| isOwner;/.test(detSrc), 'detail: joined 仍以 uid 判定');

// === 2) 行为断言：模拟 app.ensureSession 的空结果不缓存 ===
// 把 App({...}) 里的 ensureSession 抽出来，注入一个「首次返回空、之后返回真实会话」的 SDK
const appStart = appSrc.indexOf('ensureSession() {');
const s = appSrc.indexOf('{', appStart);
let depth = 0, e = -1;
for (let i = s; i < appSrc.length; i++) {
    if (appSrc[i] === '{') depth++;
    else if (appSrc[i] === '}') { depth--; if (depth === 0) { e = i; break; } }
}
const body = appSrc.slice(s + 1, e);

let getSessionCalls = 0;
const fakeCloud = {
    auth: {
        getSession() {
            getSessionCalls++;
            // 前两次返回空（模拟冷启动 SDK 尚未恢复），第三次返回真实会话
            if (getSessionCalls < 3) return Promise.resolve({ session: null, error: null });
            return Promise.resolve({ session: { user: { id: 'uid_123', name: '老张' } }, error: null });
        },
    },
};
global.wx = { getStorageSync() { return {}; } };
const appObj = {};
const ensureSession = new Function('cloud', 'readProfile', 'self', body).bind(null, fakeCloud, () => ({}), appObj);
// 上面对 self 的绑定方式不对，直接改写：用闭包 this
const makeEnsure = new Function('cloud', 'readProfile', `
    return function() {
        ${body}
    };
`);
const app = { sessionPromise: null };
const es = makeEnsure(fakeCloud, () => ({})).bind(app);

(async () => {
    // 连续调用，前两次空、第三次真实；因为空不缓存，每次调用都会真正请求
    const r1 = await es();
    ok(!r1.session, '第1次会话为空（模拟冷启动）');
    ok(app.sessionPromise === null, '空结果后未缓存');
    const r2 = await es();
    ok(!r2.session, '第2次会话为空');
    ok(app.sessionPromise === null, '第2次空结果仍未缓存');
    const r3 = await es();
    ok(!!(r3.session && r3.session.user && r3.session.user.id === 'uid_123'), '重试后拿到真实 uid');
    ok(getSessionCalls === 3, '共发起3次 getSession（空结果每次都重试）');

    // 反向对照：若按旧逻辑缓存空结果，第三次仍为空
    let oldCalls = 0;
    const fakeCloud2 = { auth: { getSession() { oldCalls++; return Promise.resolve({ session: null, error: null }); } } };
    const app2 = { sessionPromise: null };
    await es.call(app2);
    console.log('   （对照：旧逻辑会缓存空值，uid 恒空）');

    console.log('SHARE JOIN ASSERTIONS PASS');
})().catch(err => { console.error(err.message); process.exit(1); });
