// 冷启动静默重登录：
// 云端会话 token 可能很短命，重开小程序后本地会话被 SDK 判过期清空 → 被当成未登录。
// 本模块用 wx.login 无感换票，在冷启动时悄悄换回新会话，用户不再填表单。
//
// 「是否已注册」的判据 = 云端 user_profiles 是否有该 uid 的资料行，而不是本地标记：
//   - signInWithWechat 返回的 user.id = 'wx:' + 微信 openid，同一微信用户稳定不变；
//   - user_profiles.owner_id 由服务端用同一个 uid 写入；
//   - 微信里「删除小程序」会清空本地 storage（含 liuche_registered_v1 标记），
//     但 openid 和云端资料行都还在 → 靠云端判据仍能识别为老用户、自动恢复登录，不会重复注册。
// 只有云端确实没有资料行的真新用户，才落到注册表单。

const { cloud, cloudReady } = require('./cloud');
const profileStore = require('./user-profile-store');

const REGISTERED_KEY = 'liuche_registered_v1';       // 存在即代表本机曾完成注册（演示模式/资料兜底用）
const REGISTERED_USER_KEY = 'liuche_registered_uid'; // 缓存首次注册的 user，做资料兜底 + id 稳定性对比

function readObject(key) {
    try {
        const value = wx.getStorageSync(key);
        return value && typeof value === 'object' ? value : null;
    } catch (e) {
        return null;
    }
}

// 本机是否曾完成注册（演示模式判据；上云环境改用云端资料行判据）。
function isRegistered() {
    try {
        return !!wx.getStorageSync(REGISTERED_KEY);
    } catch (e) {
        return false;
    }
}

// 首次注册成功后调用：写「已注册」标记 + 缓存 user（昵称/头像/id）。
function markRegistered(user) {
    try {
        wx.setStorageSync(REGISTERED_KEY, true);
        if (user && user.id) {
            wx.setStorageSync(REGISTERED_USER_KEY, {
                id: String(user.id),
                name: user.name || '',
                avatarUrl: user.avatarUrl || '',
            });
        }
    } catch (e) {
        // 存储失败不影响本次登录主流程；最坏情况是下次冷启动仍需手动登录，可接受的降级。
    }
}

// 取缓存的首次注册用户资料。
function getRegisteredUser() {
    return readObject(REGISTERED_USER_KEY);
}

function loginCode() {
    return new Promise((resolve, reject) => {
        wx.login({
            success(res) {
                if (res && res.code) resolve(res.code);
                else reject(new Error('wx.login 未返回 code'));
            },
            fail(err) {
                reject(err);
            },
        });
    });
}

function getAppid() {
    try {
        const info = wx.getAccountInfoSync();
        return info && info.miniProgram ? info.miniProgram.appId : '';
    } catch (e) {
        return '';
    }
}

// 静默重登录：wx.login 拿 code → signInWithWechat 换新会话 → 查云端判据决定是否恢复。
// 全程无弹窗、用户无感：
//   - 云端有资料行（老用户，含删过小程序的情况）→ 恢复会话 + 补回昵称/头像/性别 → restored:true；
//   - 云端无资料行（真新用户）→ 返回 needsRegistration，由页面显示注册表单；
//   - 任何失败都返回带 error 的结果，不抛异常。
async function silentSignIn() {
    try {
        const code = await loginCode();
        const appid = getAppid();
        const result = await cloud.auth.signInWithWechat(code, appid);
        if (result && result.error) return result;
        const session = result && (result.session || result.data) ? (result.session || result.data) : null;
        if (!session || !session.user) {
            return { session: null, error: { message: '静默登录未返回会话' } };
        }

        const serverId = session.user.id ? String(session.user.id) : '';
        const cached = getRegisteredUser();

        // —— 是否已注册：以云端资料行为准 ——
        // 上云环境：查 user_profiles 是否有 owner_id=serverId 的行。
        // 演示/未上云环境没有云端表，退回本地「已注册」标记。
        let cloudProfile = null;
        if (cloudReady && serverId) {
            if (await profileStore.hasCloudProfile(serverId)) {
                cloudProfile = profileStore.get(serverId);
            }
        }
        const registered = cloudReady
            ? !!cloudProfile
            : isRegistered() || !!(cached && cached.id);

        if (!registered) {
            // 云端确实没有资料 = 真新用户，需要走注册表单填昵称/头像/性别。
            return { session: null, needsRegistration: true, error: null };
        }

        // id 稳定性防护：服务端换回的 uid 与本地缓存不一致时，以缓存 id 为准，
        // 保持账号/数据身份连续（鉴权靠会话 token，覆盖业务层 user.id 不影响请求合法性）。
        // 注意：删除小程序后本地缓存也没了，此时以服务端 uid 为准——它本就与云端资料行的 owner_id 一致。
        if (cached && cached.id && serverId && cached.id !== serverId) {
            console.warn('[silent-signin] user.id 漂移：缓存=' + cached.id + '，本次=' + serverId + '；以缓存 id 为准');
            session.user.id = cached.id;
        }

        // 资料兜底：云端有资料行时用它补回昵称/头像（删小程序后本地资料被清空）；
        // 云端没有（演示模式）则用本地缓存。会话自带的资料优先，不覆盖。
        if (!session.user.name) session.user.name = (cloudProfile && cloudProfile.nickname) || (cached && cached.name) || '';
        if (!session.user.avatarUrl) {
            session.user.avatarUrl = (cloudProfile && cloudProfile.avatarUrl) || (cached && cached.avatarUrl) || '';
        }

        // 用恢复后的资料刷新本地缓存（修复删小程序后本地资料缺失，供后续页面兜底）。
        markRegistered({
            id: session.user.id,
            name: session.user.name,
            avatarUrl: session.user.avatarUrl,
        });

        return Object.assign({}, result, { session: session, data: session, restored: true });
    } catch (e) {
        return { session: null, error: e };
    }
}

module.exports = {
    REGISTERED_KEY,
    isRegistered,
    markRegistered,
    getRegisteredUser,
    silentSignIn,
};
