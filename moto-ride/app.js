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
        appName: '溜不溜',
        isDemo: isDemo,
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
                }
                return result;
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
