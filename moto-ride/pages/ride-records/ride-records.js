// 履约统计下钻页：从「我的」页点已参加/待参加/缺席进入，
// 按状态筛选该用户的活动记录，点单条进入对应活动详情。
const riderRecords = require('../../utils/rider-records');

const STATUS_META = {
    attended: { label: '已参加', cls: 'st-attended', empty: '暂无已参加的活动' },
    upcoming: { label: '待参加', cls: 'st-upcoming', empty: '暂无待参加的活动' },
    absent: { label: '缺席', cls: 'st-absent', empty: '暂无缺席的活动' },
};

Page({
    data: {
        status: 'attended',
        title: '已参加',
        emptyText: '暂无已参加的活动',
        list: [],
        loading: true,
        loadFailed: false,
    },

    async onLoad(options) {
        const status = (options && options.status) || 'attended';
        const meta = STATUS_META[status] || STATUS_META.attended;
        this.setData({ status: status, title: meta.label, emptyText: meta.empty });
        wx.setNavigationBarTitle({ title: meta.label + '的活动' });
        // userId 缺省取当前登录用户；预留参数便于后续从他人资料页下钻。
        const userId = options && options.userId ? decodeURIComponent(options.userId) : '';
        await this.loadList(userId);
    },

    async loadList(userId) {
        try {
            let uid = userId;
            if (!uid) {
                const result = await getApp().ensureSession();
                if (result && result.error) throw result.error;
                const session = result && result.session;
                if (!session || !session.user) {
                    this.setData({ list: [], loading: false });
                    return;
                }
                uid = session.user.id || '';
            }
            // recordsOf 依赖 rider-records 的两张云端表缓存，先拉再读。
            // 只需关系字段，走轻量名单即可（不拉头像快照）。
            await Promise.all([
                riderRecords.loadLight(),
                riderRecords.loadDeparted(),
                // 标出身份（发起人/参加者），并识别已取消的活动
                riderRecords.loadRideMeta(),
            ]);
            const self = this;
            const meta = STATUS_META[this.data.status] || STATUS_META.attended;
            const history = riderRecords.recordsOf(uid).history || [];
            const list = history
                .filter(function (h) { return h.status === self.data.status; })
                .map(function (h) {
                    return Object.assign({}, h, { statusLabel: meta.label, statusCls: meta.cls });
                });
            this.setData({ list: list, loading: false, loadFailed: false });
        } catch (e) {
            this.setData({ list: [], loading: false, loadFailed: true });
        }
    },

    openDetail(event) {
        const rideId = event.currentTarget.dataset.rideid;
        if (!rideId) {
            wx.showToast({ title: '该活动暂无详情', icon: 'none' });
            return;
        }
        wx.navigateTo({ url: '/pages/detail/detail?id=' + encodeURIComponent(rideId) });
    },
});
