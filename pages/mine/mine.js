const { cloud } = require('../../utils/cloud');
const store = require('../../utils/ride-store');
const riderRecords = require('../../utils/rider-records');
const profileStore = require('../../utils/user-profile-store');

Page({
    data: {
        authState: 'checking',
        userName: '',
        avatarUrl: '',
        myCount: 0,
        activeRides: [], // 进行中的活动（status !== 'ended'）
        historyRides: [], // 历史活动（status === 'ended'）
        pendingCount: 0, // 待评价人数：与我共同参加过活动、且我还没评价的摩友
        userId: '', // 当前登录用户 id（活动记录公开开关用）
        recordsPublic: true, // 活动记录明细是否对外公开
        reviewSheetOpen: false,
        pendingRiders: [], // 待评价摩友列表 [{ id, name }]
    },

    onLoad() {
        this.restore();
    },

    onShow() {
        if (this.data.authState === 'signed-in' || this.data.authState === 'signed-out') {
            this.restore();
        }
    },

    async restore() {
        this.setData({ authState: 'checking' });
        try {
            const result = await getApp().ensureSession();
            if (result && result.error) throw result.error;
            if (!result || !result.session) {
                getApp().resetSession();
                this.setData({ authState: 'signed-out', activeRides: [], historyRides: [], myCount: 0, pendingCount: 0 });
                return;
            }
            const user = result.session.user || {};
            const userId = user.id || '';
            // 活动记录公开开关：从云端个人资料读取最新状态（老数据缺失按公开处理）
            await profileStore.load(userId);
            this.setData({
                authState: 'signed-in',
                userName: user.name || '微信用户',
                avatarUrl: user.avatarUrl || '',
                userId: userId,
                recordsPublic: profileStore.get(userId).recordsPublic !== false,
            });
            this.loadJoinedRides(result.session);
            this.loadPendingReviews(userId);
        } catch (error) {
            getApp().resetSession();
            this.setData({ authState: 'signed-out', activeRides: [], historyRides: [], myCount: 0 });
        }
    },

    onSignedIn() {
        getApp().resetSession();
        this.restore();
    },

    loadJoinedRides(session) {
        const userId = session && session.user ? session.user.id : '';
        store.listJoined(userId).then(result => {
            if (result.error) return;
            const rides = Array.isArray(result.data) ? result.data : [];
            // 已出发、已取消都归入历史；取消的活动不计违约（无结算记录）。
            const activeRides = rides.filter(r => r.status !== 'ended' && r.status !== 'cancelled');
            const historyRides = rides.filter(r => r.status === 'ended' || r.status === 'cancelled');
            this.setData({ activeRides, historyRides, myCount: rides.length });
        });
    },

    // 待评价：与我共同参加过（双方均 attended）且我还没评价过的摩友。
    async loadPendingReviews(myId) {
        if (!myId) { this.setData({ pendingCount: 0, pendingRiders: [] }); return; }
        try {
            await riderRecords.loadDeparted();
            const coRiders = riderRecords.coAttendedRiders(myId);
            // 批量拉这些摩友的资料，读取 reviews 判断我是否已经评价过。
            if (coRiders.length) await profileStore.loadMany(coRiders.map(r => r.id));
            const pending = coRiders.filter(r => !profileStore.hasReviewed(r.id, myId));
            this.setData({ pendingCount: pending.length, pendingRiders: pending });
        } catch (e) {
            this.setData({ pendingCount: 0, pendingRiders: [] });
        }
    },

    // 活动记录公开开关：控制他人能否看到我的活动记录明细
    onRecordsPublicChange(event) {
        const value = !!(event && event.detail && event.detail.value);
        if (!this.data.userId) return;
        this.setData({ recordsPublic: value });
        profileStore.setRecordsPublic(this.data.userId, value);
        wx.showToast({ title: value ? '已公开记录' : '已设为不显示记录', icon: 'none' });
    },

    // 打开待评价弹层
    openPendingReviews() {
        this.setData({ reviewSheetOpen: true });
    },
    closeReviewSheet() {
        this.setData({ reviewSheetOpen: false });
    },
    noop() {},

    // 点某位待评价摩友 → 进入其资料页写评价
    goReviewRider(event) {
        const id = event.currentTarget.dataset.id;
        const name = event.currentTarget.dataset.name || '摩友';
        if (!id) return;
        this.setData({ reviewSheetOpen: false });
        wx.navigateTo({ url: '/pages/profile/profile?id=' + encodeURIComponent(id) + '&name=' + encodeURIComponent(name) });
    },

    async signOut() {
        const self = this;
        wx.showModal({
            title: '退出登录',
            content: '确定要退出当前账号吗？',
            confirmColor: '#ff5a1f',
            success: async result => {
                if (!result.confirm) return;
                try {
                    await cloud.auth.signOut();
                } catch (e) {
                    // 即使本地清理失败也重置会话状态
                }
                getApp().resetSession();
                getApp().clearProfile();
                self.setData({ authState: 'signed-out', activeRides: [], historyRides: [], myCount: 0, userName: '', avatarUrl: '', pendingCount: 0, pendingRiders: [], userId: '', recordsPublic: true });
            },
        });
    },

    goProfile() {
        wx.navigateTo({ url: '/pages/profile/profile?self=1' });
    },

    goPublish() {
        wx.navigateTo({ url: '/pages/publish/publish' });
    },

    goDiscover() {
        wx.switchTab({ url: '/pages/index/index' });
    },

    openDetail(event) {
        const id = event.currentTarget.dataset.id;
        wx.navigateTo({ url: '/pages/detail/detail?id=' + id });
    },
});
