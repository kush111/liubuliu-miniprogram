const { cloud, isDemo } = require('./utils/cloud');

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

    // 会话缓存：登录或退出后重置，避免各页面重复请求会话。
    ensureSession() {
        if (!this.sessionPromise) {
            this.sessionPromise = cloud.auth.getSession().then(result => {
                // 把用户填写的微信昵称头像合并进会话，供发布/我的等页面统一展示。
                const profile = readProfile();
                if (result && result.session && result.session.user) {
                    const user = result.session.user;
                    if (profile.nickname) user.name = profile.nickname;
                    if (profile.avatarUrl) user.avatarUrl = profile.avatarUrl;
                    user.provider = 'wechat';
                    return result;
                }
                // 冷启动（尤其从分享链接直达详情页、不经过首页 restore）时，
                // SDK 可能尚未恢复会话而返回空。空结果绝不缓存：否则后续轮询一直拿到
                // 这个空值，uid 恒为空 → 已报名用户被误判为未报名、满员时无法操作。
                this.sessionPromise = null;
                return result && result.error ? result : { session: null, error: null };
            }).catch(err => {
                // 请求失败同样不缓存，给下次调用（含轮询）重试机会。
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
