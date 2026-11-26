const { cloud, isDemo } = require('./utils/cloud');
const silentSignin = require('./utils/silent-signin');

// 微信昵称/头像：登录页不再提供手动选择或填写入口，保持一键登录体验。
// 登录身份走 wx.login + auth.signInWithWechat；若会话返回微信头像昵称则自动沿用，
// 没有则返回空，由各页面展示默认昵称/头像占位。
const PROFILE_KEY = 'moto_wechat_profile';

function readProfile() {
    try {
        const value = wx.getStorageSync(PROFILE_KEY);
        return value && typeof value === 'object' ? value : {};
    } catch (e) {
        return {};
    }
}

App({
    globalData: {
        appName: '溜车不',
        isDemo: isDemo,
        // 从活动成员列表点头像进他人资料页时，临时带一份列表里已解析出的头像做兜底
        // （对方头像可能只存在报名快照/本地会话里，云端 user_profiles 尚无头像）。
        memberAvatarHints: {},
        // 列表页已加载过的活动摘要：详情页用它做首屏种子，先渲染再静默刷新，避免白屏。
        rideCache: {},
    },

    // 给会话合并本地昵称头像：静默重登录与正常恢复走同一套展示逻辑。
    _mergeProfile(result) {
        if (result && result.session && result.session.user) {
            const profile = readProfile();
            const user = result.session.user;
            if (profile.nickname) user.name = profile.nickname;
            if (profile.avatarUrl) user.avatarUrl = profile.avatarUrl;
            user.provider = 'wechat';
        }
        return result;
    },

    // 会话缓存：登录或退出后重置，避免各页面重复请求会话。
    ensureSession() {
        if (!this.sessionPromise) {
            this.sessionPromise = cloud.auth.getSession().then(result => {
                if (result && result.session && result.session.user) {
                    return this._mergeProfile(result);
                }
                // 会话为空：冷启动无条件尝试静默重登录（wx.login 无感换票）。
                // 判据在 silentSignIn 内部改成「云端是否已有该微信用户的资料行」：
                // 微信里删除小程序会清空本地标记，但 openid 与云端资料都还在，老用户仍能自动恢复；
                // 只有真新用户才返回 needsRegistration、落到注册表单。
                // sessionPromise 天然防并发：restore 与轮询共享同一 Promise，只换一次票。
                return silentSignin.silentSignIn().then(fresh => {
                    if (fresh && fresh.session && fresh.session.user) {
                        return this._mergeProfile(fresh);
                    }
                    // 真新用户 / 静默失败都落到登录页：空结果不缓存，给下次调用重试机会。
                    this.sessionPromise = null;
                    return fresh && fresh.error ? fresh : { session: null, error: null };
                });
            }).catch(err => {
                this.sessionPromise = null;
                return { session: null, error: err };
            });
        }
        return this.sessionPromise;
    },

    // 保存微信昵称头像；保存后重置会话缓存，确保下一次读取带上最新资料。
    saveProfile(profile) {
        const next = Object.assign({}, readProfile(), profile || {});
        try {
            wx.setStorageSync(PROFILE_KEY, next);
        } catch (e) {
            // 演示模式下存储失败不影响登录主流程
        }
        this.resetSession();
    },

    clearProfile() {
        try {
            wx.removeStorageSync(PROFILE_KEY);
        } catch (e) {
            // ignore
        }
    },

    resetSession() {
        this.sessionPromise = null;
    },
});
