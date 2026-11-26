// 云客户端：全局唯一实例，数据库 / 登录 / 文件等模块共用。
// 初始化参数来自云服务激活成功后返回的 publicConfig（已填入下方 CONFIG）。
// 数据真正存云端、跨设备共享。endpoint 来自 publicConfig，发布复用同一 applicationId
// 以保持 Origin 一致，切勿改成硬编码或猜测的域名。

const { createMiniProgramWorkBuddyCloud } = require('@tencent-ai/workbuddy-cloud-sdk/miniprogram');
const { createDiagnosticWx } = require('./workbuddy-cloud-diagnostics');
const { demoCloud, isDemo: demoIsDemo } = require('./demo-cloud');

const CONFIG = {
    endpoint: 'https://mp-api.app.workbuddy.host',
    // 真实凭据不入库：本地开发从 .workbuddy/secrets/cloud.js.real 恢复；
    // clone 后需在此填入自己的 publishableKey / workBuddyOAuthClientId。
    publishableKey: 'wbpk_REPLACE_WITH_YOUR_KEY',
    workBuddyOAuthClientId: 'cb_REPLACE_WITH_YOUR_CLIENT_ID',
};

const NOT_READY = {
    code: 'CLOUD_NOT_READY',
    message: '云端服务尚未开通，请稍后再试',
};

function notReadyError() {
    return { code: NOT_READY.code, message: NOT_READY.message };
}

function isConfigured(config) {
    return typeof config.endpoint === 'string' && config.endpoint.trim() !== ''
        && typeof config.publishableKey === 'string' && config.publishableKey.trim() !== '';
}

// 云端未开通时的降级客户端：
// 接口形状与真实 SDK 一致，保证 app.js / 页面 / 数据访问层加载不崩；
// 但所有调用都明确返回“未开通”，绝不伪造数据或伪装成可用。
function createNotReadyCloud() {
    function createQuery() {
        const query = {
            select() { return query; },
            order() { return query; },
            eq() { return query; },
            insert() { return query; },
            update() { return query; },
            delete() { return query; },
            then(resolve) {
                resolve({ data: [], error: notReadyError() });
            },
        };
        return query;
    }

    return {
        __cloudReady: false,
        auth: {
            getSession() {
                return Promise.resolve({ session: null, error: null });
            },
            sendOtp() {
                return Promise.resolve({ data: null, error: notReadyError() });
            },
            verifyOtp() {
                return Promise.resolve({ data: null, error: notReadyError() });
            },
            signInWithWechat() {
                return Promise.resolve({ data: null, error: notReadyError() });
            },
            signOut() {
                return Promise.resolve({ error: null });
            },
        },
        database: {
            from() { return createQuery(); },
        },
    };
}

let cloud;
let cloudReady = false;
let isDemo = false;

if (isConfigured(CONFIG)) {
    // 已上云：初始化失败绝不静默降级成演示模式，避免"看起来能用、实际没存云端"的假象。
    try {
        cloud = createMiniProgramWorkBuddyCloud({
            endpoint: CONFIG.endpoint,
            publishableKey: CONFIG.publishableKey,
            workBuddyOAuthClientId: CONFIG.workBuddyOAuthClientId,
            wx: createDiagnosticWx(wx),
        });
        cloudReady = !!(cloud && cloud.database && typeof cloud.database.from === 'function');
        if (!cloudReady) {
            console.error('[cloud] SDK 客户端缺少 database.from，请检查 SDK 构建产物');
        }
    } catch (error) {
        cloudReady = false;
        console.error('[cloud] SDK 初始化失败', error && error.message);
    }
    isDemo = false;
    if (!cloudReady) {
        // 云端已配置但客户端不可用：用一个明确报错的客户端，不伪装成演示数据。
        cloud = createNotReadyCloud();
    }
} else {
    // 理论上不会发生（CONFIG 已填入）。保留仅为极端情况下不崩溃，并明确标注演示。
    console.warn('[cloud] 云端配置缺失，降级为本地演示模式');
    cloud = demoCloud;
    cloudReady = false;
    isDemo = demoIsDemo;
}

// 会话结构归一化：
// 真实 SDK 的 CloudResult 把会话放在 data（{ data: session, error }），
// 而演示客户端与全部页面按 { session } 读取 ensureSession() 的结果。
// 这里给 auth 结果补一个 session 别名，保留 data 原字段，业务代码无需区分两种客户端。
function withSessionAlias(result) {
    if (result && !('session' in result) && result.data) {
        return Object.assign({}, result, { session: result.data });
    }
    return result;
}

if (cloud && cloud.auth && typeof cloud.auth.getSession === 'function') {
    const rawGetSession = cloud.auth.getSession.bind(cloud.auth);
    cloud.auth.getSession = () => rawGetSession().then(withSessionAlias);
    if (typeof cloud.auth.signInWithWechat === 'function') {
        const rawSignIn = cloud.auth.signInWithWechat.bind(cloud.auth);
        cloud.auth.signInWithWechat = (code, appid) => rawSignIn(code, appid).then(withSessionAlias);
    }
}

module.exports = { cloud, cloudReady, isDemo };
