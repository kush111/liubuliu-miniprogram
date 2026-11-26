const store = require('../../utils/ride-store');
const riderRecords = require('../../utils/rider-records');
const profileStore = require('../../utils/user-profile-store');

Page({
    data: {
        authState: 'checking',
        userName: '',
        avatarUrl: '',
        recordStats: { attended: 0, upcoming: 0, absent: 0, breachRate: 0 }, // 履约统计（与资料页同源）
        activeRides: [], // 进行中的活动（status !== 'ended'）
        historyRides: [], // 历史活动（status === 'ended'）
        userId: '', // 当前登录用户 id（活动记录公开开关用）
        recordsPublic: true, // 活动记录明细是否对外公开（默认公开）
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
                this.setData({ authState: 'signed-out', activeRides: [], historyRides: [], recordStats: { attended: 0, upcoming: 0, absent: 0, breachRate: 0 } });
                return;
            }
            const user = result.session.user || {};
            const userId = user.id || '';
            // 履约统计 + 公开开关：先拉资料与履约数据到本地缓存，再读取渲染。
            // 履约统计只需要「谁报了哪场」的关系字段：走轻量名单，不拉头像快照（约省 130KB）。
            // 头像统一由 profileStore 提供。
            await Promise.all([
                profileStore.load(userId),
                riderRecords.loadLight(),
                riderRecords.loadDeparted(),
            ]);
            const stats = riderRecords.recordsOf(userId).stats;
            // 头像/昵称优先取云端资料（上面已 profileStore.load）：删小程序后本地资料被清、
            // 会话里往往没带头像，若用 session.user.avatarUrl 就会显示成文字占位；
            // 资料页正是这个口径，所以点进去反而正常。这里对齐，会话仅作兜底。
            const profile = profileStore.get(userId);
            const usable = profileStore.isUsableAvatar;
            const avatarUrl = usable(profile.avatarUrl) ? profile.avatarUrl
                : (usable(user.avatarUrl) ? user.avatarUrl : '');
            this.setData({
                authState: 'signed-in',
                userName: profile.nickname || user.name || '微信用户',
                avatarUrl: avatarUrl,
                userId: userId,
                recordStats: stats,
                recordsPublic: profile.recordsPublic !== false,
            });
            this.loadJoinedRides(result.session);
        } catch (error) {
            getApp().resetSession();
            this.setData({ authState: 'signed-out', activeRides: [], historyRides: [] });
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
            this.setData({ activeRides, historyRides });
        });
    },

    // 履约统计下钻：已参加/待参加/缺席分别进入对应状态的活动清单
    openRecordList(event) {
        const status = event && event.currentTarget && event.currentTarget.dataset.status;
        if (!status) return;
        wx.navigateTo({ url: '/pages/ride-records/ride-records?status=' + encodeURIComponent(status) });
    },

    // 活动记录公开开关：只控制他人能否看到我的活动记录明细
    // （资料页顶部「缺席 / 履约率」总量始终公开，属于信用画像）
    // 自绘开关：点按取反（原生 switch 的 event.detail.value 已不再有）
    onRecordsPublicChange() {
        const value = !this.data.recordsPublic;
        if (!this.data.userId) return;
        this.setData({ recordsPublic: value });
        profileStore.setRecordsPublic(this.data.userId, value);
        wx.showToast({ title: value ? '已公开记录' : '已隐藏记录', icon: 'none' });
    },

    // 反馈建议入口：独立页面填写，提交写入云端 feedbacks 表。
    goFeedback() {
        wx.navigateTo({ url: '/pages/feedback/feedback' });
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
        // 交给详情页做首屏种子，点进来直接有内容，不用先看 loading。
        const ride = (this.data.activeRides || []).concat(this.data.historyRides || [])
            .filter(r => String(r.id) === String(id))[0];
        if (ride) {
            const cache = getApp().globalData.rideCache || (getApp().globalData.rideCache = {});
            cache[String(id)] = ride;
        }
        wx.navigateTo({ url: '/pages/detail/detail?id=' + id });
    },
});
