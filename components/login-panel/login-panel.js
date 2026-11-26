// 微信一键登录组件。
// 身份：wx.login 拿 code -> cloud.auth.signInWithWechat(code, appid) 换会话。
// 头像昵称：微信自 2021 年起不再随 wx.login 静默返回，走官方「头像昵称填写能力」——
//   button open-type="chooseAvatar" + input type="nickname"，用户点选/带出微信资料。
// 顺序：先填头像昵称注册，再选性别（性别写入后锁定）。

const { cloud } = require('../../utils/cloud');
const profileStore = require('../../utils/user-profile-store');
const avatarUtil = require('../../utils/avatar-util');
const silentSignin = require('../../utils/silent-signin');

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

Component({
    data: {
        avatarUrl: '', // 微信头像（chooseAvatar 点选）
        nickname: '', // 微信昵称（type=nickname 带出）
        gender: '', // 注册时勾选，必填；写入后锁定不可更改
        genderOptions: [
            { value: '男', symbol: '♂', label: '男' },
            { value: '女', symbol: '♀', label: '女' },
        ],
        submitting: false,
        error: '',
    },

    lifetimes: {
        attached() {
            this.alive = true;
        },
        detached() {
            this.alive = false;
        },
    },

    methods: {
        onChooseAvatar(event) {
            const url = event.detail && event.detail.avatarUrl ? event.detail.avatarUrl : '';
            if (url) this.setData({ avatarUrl: url, error: '' });
        },

        onNicknameInput(event) {
            this.setData({ nickname: event.detail.value || '', error: '' });
        },

        onGenderTap(event) {
            this.setData({ gender: event.currentTarget.dataset.value || '', error: '' });
        },

        // 把微信临时头像路径读成 base64 data URI（跨设备/重启后仍可显示）。
        // 实现在 utils/avatar-util，含 http://tmp/ 这类 iOS 临时路径的兜底读取。
        readImageAsDataUri(filePath) {
            return avatarUtil.readImageAsDataUri(filePath);
        },

        async submit() {
            if (this.data.submitting) return;
            if (this.data.gender !== '男' && this.data.gender !== '女') {
                this.setData({ error: '请先选择性别（注册后不可更改）' });
                return;
            }
            this.setData({ submitting: true, error: '' });
            try {
                const code = await loginCode();
                let appid = '';
                try {
                    const info = wx.getAccountInfoSync();
                    appid = info && info.miniProgram ? info.miniProgram.appId : '';
                } catch (e) {
                    appid = '';
                }
                const completed = await cloud.auth.signInWithWechat(code, appid);
                if (this.alive === false) return;
                if (completed && completed.error) {
                    this.setData({
                        submitting: false,
                        error: completed.error.message || '微信登录失败，请重试',
                    });
                    return;
                }
                const session = completed && completed.data ? completed.data : null;
                const user = session && session.user ? session.user : null;
                // 头像昵称以用户在登录卡点选/带出的微信资料为准；会话自带的作为兜底。
                const nickname = (this.data.nickname || '').trim()
                    || (user && user.name) || '微信用户';
                let avatarRaw = this.data.avatarUrl || (user && user.avatarUrl) || '';
                // chooseAvatar 返回的是临时路径（wxfile://tmp_ / iOS 的 http://tmp/），
                // 必须转成 base64 才能跨设备持久显示；读失败就留空，绝不上传临时地址。
                let avatarData = avatarRaw;
                if (avatarRaw && !avatarUtil.isPersistentImage(avatarRaw)) {
                    avatarData = await this.readImageAsDataUri(avatarRaw);
                }
                // 本地会话即时可用（供发布/报名写快照），云端持久化（供别人/跨设备查看）。
                // 头像没取到时不要用空值覆盖本地会话：保留上次可用的头像。
                getApp().saveProfile(avatarData
                    ? { nickname: nickname, avatarUrl: avatarData }
                    : { nickname: nickname });
                // 写「本机已注册」标记并缓存 user：供冷启动静默重登录 + 资料兜底 + id 稳定性对比。
                // 放在 saveProfile 之后、云端资料写入之前：只要微信身份建立就算注册，避免云端写入失败导致下次仍要重填。
                if (user) silentSignin.markRegistered(user);
                // 注册时把性别写入云端资料层并锁定；昵称头像一并上云。
                // 先 load 一次确保读到云端已有的资料（老用户不会被重复写入，已锁定会被拒）。
                const uid = user ? String(user.id) : '';
                if (uid) {
                    await profileStore.load(uid);
                    await profileStore.setGender(uid, this.data.gender);
                    await profileStore.setProfileInfo(uid, {
                        nickname: nickname,
                        // 头像读取失败或本次没选时传 undefined：只更新昵称，保留云端已有头像。
                        // 传 '' 会把老用户之前设好的头像清空——表现为「重新登录一次头像就没了，
                        // 还得再进资料页设一次」。注册这一步本身就是头像的正式设置时机。
                        avatarUrl: avatarData || undefined,
                    });
                }
                this.setData({ submitting: false, error: '' });
                this.triggerEvent('signedin');
            } catch (e) {
                if (this.alive === false) return;
                this.setData({
                    submitting: false,
                    error: (e && e.message) || '微信登录失败，请重试',
                });
            }
        },
    },
});
