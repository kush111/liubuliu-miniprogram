const profileStore = require('../../utils/user-profile-store');
const riderRecords = require('../../utils/rider-records');
const bikeCatalog = require('../../utils/bike-catalog');

// 性别只在注册时选定；这里仅按性别生成名片符号的配色 class（♂ 蓝 / ♀ 粉）。
function genderClassOf(gender) {
    return gender === '男' ? 'male' : (gender === '女' ? 'female' : '');
}

// 车型来自 utils/bike-catalog.js 全量车型库（366 款 + 11 个类别），支持本地关键词搜索。

// 履约记录状态文案与样式
const RECORD_STATUS = {
    attended: { label: '已参加', cls: 'rec-done' },
    upcoming: { label: '待参加', cls: 'rec-upcoming' },
    absent: { label: '缺席', cls: 'rec-absent' },
};

function decorateHistory(history) {
    return (Array.isArray(history) ? history : []).map(function (h) {
        const meta = RECORD_STATUS[h.status] || RECORD_STATUS.upcoming;
        return Object.assign({}, h, {
            statusLabel: meta.label,
            statusCls: meta.cls,
        });
    });
}

// WXML 不支持 String.repeat，这里预计算星级展示串。
function decorateReviews(reviews) {
    return (Array.isArray(reviews) ? reviews : []).map(function (r) {
        const stars = Number(r.stars) || 0;
        return Object.assign({}, r, {
            starsText: '★'.repeat(stars) + '☆'.repeat(Math.max(0, 5 - stars)),
        });
    });
}

Page({
    data: {
        userId: '',
        userName: '',
        isSelf: false,
        loading: true,
        avatarUrl: '',
        gender: '',
        genderSymbol: '', // 名片显示用符号：♂ / ♀
        genderClass: '', // 符号配色：male 蓝 / female 粉
        bikeModels: [], // 车型多选（具体型号）
        bikeText: '', // 车型拼接串（WXML 显示用）
        bikePickerOpen: false, // 车型多选弹层
        bikeDraft: [], // 弹层里待保存的车型
        bikeCustom: '', // 弹层里的自定义输入
        bikeQuery: '', // 车型搜索关键词
        bikeResults: [], // 搜索结果（无关键词时为热门车型）
        photos: [],
        reviews: [],
        canReview: false, // 是否可评价此人：非本人 + 共同参加过 + 未评价过
        myId: '', // 当前登录用户 id（评价者）
        myName: '', // 当前登录用户昵称（评价署名）
        // 履约记录
        recordStats: { total: 0, attended: 0, absent: 0, upcoming: 0, rate: 100 },
        recordHistory: [],
        recordsPublic: true, // 履约明细是否对外公开（本人开关状态）
        recordsVisible: true, // 当前访客是否可见明细：本人恒 true，外人看 recordsPublic
        // 编辑头像昵称弹层
        profileSheetOpen: false,
        editNickname: '',
        editAvatarUrl: '',
    },

    onLoad(options) {
        const self = options && options.self === '1';
        const id = options && options.id ? decodeURIComponent(options.id) : '';
        const name = options && options.name ? decodeURIComponent(options.name) : '';
        this.setData({
            isSelf: self,
            userId: id,
            userName: name || (self ? '' : '摩友'),
        });
        this.load();
    },

    async load() {
        let session = null;
        try {
            const result = await getApp().ensureSession();
            if (result && !result.error) session = result.session;
        } catch (e) {
            session = null;
        }
        const user = session && session.user ? session.user : {};
        const self = this.data.isSelf;
        const userId = self ? (user.id || 'self') : this.data.userId;

        // 云端：先拉资料与履约数据到本地缓存，再读取渲染。
        await Promise.all([
            profileStore.load(userId),
            riderRecords.load(),
            riderRecords.loadDeparted(),
        ]);
        const profile = profileStore.get(userId);
        const records = riderRecords.recordsOf(userId);
        const models = profileStore.normalizeBikeModels(profile.bikeModels);
        // 明细公开开关：老数据缺失按公开处理；本人永远可见，外人依开关。
        const recordsPublic = profile.recordsPublic !== false;
        // 昵称头像优先取云端资料（跨设备、别人可见），本地会话/传入名作为兜底。
        const displayName = profile.nickname
            || (self ? (user.name || '微信用户') : (this.data.userName || '摩友'));
        // 他人头像兜底：优先云端资料；临时/失效路径视为无头像，再依次用
        // 资料层缓存种子（列表点头像时种入）+ 全局临时缓存，都不行才显示文字占位。
        const usable = profileStore.isUsableAvatar;
        const hints = (getApp().globalData && getApp().globalData.memberAvatarHints) || {};
        const avatarHint = self ? '' : (hints[this.data.userId] || '');
        const cachedAvatar = profileStore.get(userId).avatarUrl || '';
        const selfAvatar = self ? (user.avatarUrl || '') : '';
        const candidates = [profile.avatarUrl, cachedAvatar, avatarHint, selfAvatar];
        let displayAvatar = '';
        for (let i = 0; i < candidates.length; i++) {
            if (usable(candidates[i])) { displayAvatar = candidates[i]; break; }
        }
        // 评价权限：非本人 + 当前已登录 + 双方共同参加过活动 + 我还没评价过对方。
        const myId = user.id || '';
        const coAttended = !self && !!myId && riderRecords.hasCoAttended(myId, userId);
        const alreadyReviewed = !!myId && profileStore.hasReviewed(userId, myId);
        this.setData({
            loading: false,
            userId: userId,
            userName: displayName,
            avatarUrl: displayAvatar,
            gender: profile.gender || '',
            genderSymbol: profileStore.genderSymbol(profile.gender),
            genderClass: genderClassOf(profile.gender),
            bikeModels: models,
            bikeText: models.join('、'),
            photos: Array.isArray(profile.photos) ? profile.photos : [],
            reviews: decorateReviews(profile.reviews),
            recordStats: records.stats,
            recordHistory: decorateHistory(records.history),
            recordsPublic: recordsPublic,
            recordsVisible: self || recordsPublic,
            canReview: coAttended && !alreadyReviewed,
            myId: myId,
            myName: user.name || '摩友',
        });
    },

    // 自己：打开编辑头像昵称弹层
    openProfileSheet() {
        if (!this.data.isSelf) return;
        this.setData({
            profileSheetOpen: true,
            editNickname: this.data.userName === '微信用户' ? '' : this.data.userName,
            editAvatarUrl: this.data.avatarUrl || '',
        });
    },

    closeProfileSheet() {
        this.setData({ profileSheetOpen: false });
    },

    // 编辑弹层里选头像：chooseAvatar 返回临时路径，先本地预览，保存时转 base64。
    onEditChooseAvatar(event) {
        const url = event.detail && event.detail.avatarUrl ? event.detail.avatarUrl : '';
        if (url) this.setData({ editAvatarUrl: url, error: '' });
    },

    onEditNicknameInput(event) {
        this.setData({ editNickname: event.detail.value || '' });
    },

    // 保存头像昵称：头像转 base64 上云，昵称同步云端 + 本地会话。
    async saveProfileInfo() {
        if (!this.data.isSelf) return;
        const nickname = (this.data.editNickname || '').trim() || '微信用户';
        let avatarData = this.data.editAvatarUrl || '';
        if (avatarData && !/^(data:image\/|https?:\/\/)/.test(avatarData)) {
            // 临时路径（wxfile://tmp_）转 base64，才能跨设备显示。
            wx.showLoading({ title: '保存中…', mask: true });
            avatarData = await this.readImageAsDataUri(avatarData);
        }
        const uid = this.data.userId;
        const result = await profileStore.setProfileInfo(uid, {
            nickname: nickname,
            avatarUrl: avatarData,
        });
        // 同步本地会话，供发布/报名写快照。
        getApp().saveProfile({ nickname: nickname, avatarUrl: avatarData });
        this.setData({ profileSheetOpen: false });
        this.refreshFromStore();
        this.setData({ userName: nickname, avatarUrl: avatarData });
        if (wx.hideLoading) wx.hideLoading();
        if (result && result.error) {
            wx.showToast({ title: '保存失败，请重试', icon: 'none' });
        } else {
            wx.showToast({ title: '已保存', icon: 'success' });
        }
    },

    noop() {},

    // 自己：打开车型搜索多选弹层
    openBikePicker() {
        if (!this.data.isSelf) return;
        this.setData({
            bikePickerOpen: true,
            bikeDraft: this.data.bikeModels.slice(),
            bikeCustom: '',
            bikeQuery: '',
            bikeResults: bikeCatalog.searchBikes(''),
        });
    },

    closeBikePicker() {
        this.setData({ bikePickerOpen: false });
    },

    // 车型搜索：输入关键词实时过滤全量车型库
    onBikeQueryInput(event) {
        const q = event.detail.value || '';
        this.setData({ bikeQuery: q, bikeResults: bikeCatalog.searchBikes(q) });
    },

    // 清空搜索框，恢复热门车型
    clearBikeQuery() {
        this.setData({ bikeQuery: '', bikeResults: bikeCatalog.searchBikes('') });
    },

    onBikeCustomInput(event) {
        this.setData({ bikeCustom: event.detail.value || '' });
    },

    // 点击车型（搜索结果/热门）：选中则移除，未选则加入（上限 8）
    togglePresetBike(event) {
        const bike = event.currentTarget.dataset.bike;
        const draft = this.data.bikeDraft.slice();
        const i = draft.indexOf(bike);
        if (i >= 0) draft.splice(i, 1);
        else {
            if (draft.length >= 8) {
                wx.showToast({ title: '最多选 8 个车型', icon: 'none' });
                return;
            }
            draft.push(bike);
        }
        this.setData({ bikeDraft: draft });
    },

    // 自定义车型：把输入加入草稿
    addCustomBike() {
        const value = (this.data.bikeCustom || '').trim();
        if (!value) return;
        if (this.data.bikeDraft.length >= 8 && this.data.bikeDraft.indexOf(value) < 0) {
            wx.showToast({ title: '最多选 8 个车型', icon: 'none' });
            return;
        }
        const draft = profileStore.normalizeBikeModels(this.data.bikeDraft.concat([value]));
        this.setData({ bikeDraft: draft, bikeCustom: '' });
    },

    // 从草稿移除某个车型
    removeDraftBike(event) {
        const bike = event.currentTarget.dataset.bike;
        this.setData({ bikeDraft: this.data.bikeDraft.filter(x => x !== bike) });
    },

    // 保存车型多选：等待云端写入完成后刷新，保证所有人可见一致。
    async saveBikeModels() {
        if (!this.data.isSelf) return;
        const list = profileStore.normalizeBikeModels(this.data.bikeDraft);
        wx.showLoading({ title: '保存中…', mask: true });
        await profileStore.setBikeModels(this.data.userId, list);
        // 立即刷新本地缓存视图
        const saved = profileStore.get(this.data.userId).bikeModels || [];
        this.setData({ bikeModels: saved, bikeText: saved.join('、'), bikePickerOpen: false });
        if (wx.hideLoading) wx.hideLoading();
        wx.showToast({ title: list.length ? '已更新车型' : '已清空车型', icon: 'success' });
        // 从云端回读一次，确保跨设备同步到最新值
        profileStore.load(this.data.userId).then(() => this.refreshFromStore());
    },

    // 自己：从相册添加照片。
    // 关键：微信 chooseMedia 返回的是临时路径，重启/换设备即失效，不能当作持久地址存云端。
    // 这里把每张图读成 base64 data URI 后一次性写入云端 user_profiles.photos，
    // 保证任何设备进入资料页都能看到。
    addPhoto() {
        if (!this.data.isSelf) return;
        const self = this;
        wx.chooseMedia({
            count: 6,
            mediaType: ['image'],
            sourceType: ['album', 'camera'],
            sizeType: ['compressed'],
            success(res) {
                const files = res && res.tempFiles ? res.tempFiles : [];
                if (files.length === 0) return;
                wx.showLoading({ title: '正在保存…', mask: true });
                // 逐张读取为 base64（读文件是异步的，用 Promise.all 汇总后一次写入）
                Promise.all(files.map(function (file) {
                    return self.readImageAsDataUri(file.tempFilePath);
                })).then(function (uris) {
                    const valid = uris.filter(Boolean);
                    if (valid.length === 0) {
                        wx.hideLoading();
                        wx.showToast({ title: '图片读取失败', icon: 'none' });
                        return;
                    }
                    return profileStore.addPhotos(self.data.userId, valid).then(function (result) {
                        wx.hideLoading();
                        self.refreshFromStore();
                        if (result && result.error) {
                            wx.showToast({ title: '保存失败，请重试', icon: 'none' });
                        } else {
                            wx.showToast({ title: '已添加照片', icon: 'success' });
                        }
                    });
                }).catch(function () {
                    wx.hideLoading();
                    wx.showToast({ title: '添加照片失败', icon: 'none' });
                });
            },
            fail(err) {
                const msg = err && err.errMsg ? err.errMsg : '';
                if (msg.indexOf('cancel') < 0) {
                    wx.showToast({ title: '添加照片失败', icon: 'none' });
                }
            },
        });
    },

    // 把临时图片路径读成 base64 data URI。压缩图体积可控，适合存云端 JSON 字段。
    readImageAsDataUri(filePath) {
        return new Promise(function (resolve) {
            if (!filePath) { resolve(''); return; }
            wx.getFileSystemManager().readFile({
                filePath: filePath,
                encoding: 'base64',
                success: function (r) {
                    const ext = /\.([a-zA-Z0-9]+)$/.exec(filePath);
                    const raw = ext ? ext[1].toLowerCase() : '';
                    const mime = raw === 'jpg' || raw === 'jpeg' ? 'jpeg' : (raw === 'gif' ? 'gif' : 'png');
                    resolve('data:image/' + mime + ';base64,' + (r.data || ''));
                },
                fail: function () { resolve(''); },
            });
        });
    },

    // 删除自己的照片（相册添加的；预置示例也可删）
    removePhoto(event) {
        if (!this.data.isSelf) return;
        const id = event.currentTarget.dataset.id;
        const self = this;
        wx.showModal({
            title: '删除照片',
            content: '确定删除这张照片吗？',
            confirmColor: '#ff5a1f',
            success(r) {
                if (!r.confirm) return;
                profileStore.removePhoto(self.data.userId, id).then(function () {
                    self.refreshFromStore();
                    wx.showToast({ title: '已删除', icon: 'success' });
                });
            },
        });
    },

    previewPhoto(event) {
        const src = event.currentTarget.dataset.src;
        if (!src) return;
        wx.previewImage({ current: src, urls: [src] });
    },

    refreshFromStore() {
        const profile = profileStore.get(this.data.userId);
        const models = profileStore.normalizeBikeModels(profile.bikeModels);
        const patch = {
            photos: Array.isArray(profile.photos) ? profile.photos : [],
            reviews: decorateReviews(profile.reviews),
            gender: profile.gender || '',
            genderSymbol: profileStore.genderSymbol(profile.gender),
            genderClass: genderClassOf(profile.gender),
            bikeModels: models,
            bikeText: models.join('、'),
            // 从 store 读最新值，本人恒可见，外人依开关
            recordsPublic: profile.recordsPublic !== false,
            recordsVisible: this.data.isSelf || profile.recordsPublic !== false,
        };
        // 云端有可用昵称/头像时同步到展示（失效临时路径不覆盖已显示的好头像）。
        if (profile.nickname) patch.userName = profile.nickname;
        if (profileStore.isUsableAvatar(profile.avatarUrl)) patch.avatarUrl = profile.avatarUrl;
        this.setData(patch);
    },

    // 给对方写评价：仅共同参加过活动、且未评价过的摩友可评价。
    writeReview() {
        if (this.data.isSelf || !this.data.canReview) {
            wx.showToast({ title: '只能评价一起参加过活动的摩友', icon: 'none' });
            return;
        }
        const self = this;
        wx.showModal({
            title: '写评价',
            content: '说说这位摩友怎么样（例如：守时、技术好、路线棒）',
            editable: true,
            placeholderText: '输入评价内容',
            confirmColor: '#ff5a1f',
            success(res) {
                if (!res.confirm) return;
                const text = (res.content || '').trim();
                if (!text) {
                    wx.showToast({ title: '请输入评价内容', icon: 'none' });
                    return;
                }
                profileStore.addReview(self.data.userId, {
                    reviewerId: self.data.myId,
                    reviewer: self.data.myName || '摩友',
                    stars: 5,
                    text: text,
                });
                // 已提交后本页不可再评价，刷新列表与按钮态。
                self.setData({ canReview: false });
                self.refreshFromStore();
                wx.showToast({ title: '评价已发布', icon: 'success' });
            },
        });
    },
});
