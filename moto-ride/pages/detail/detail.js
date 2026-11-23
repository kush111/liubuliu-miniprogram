const store = require('../../utils/ride-store');
const riderRecords = require('../../utils/rider-records');
const checkinStore = require('../../utils/checkin-store');
const profileStore = require('../../utils/user-profile-store');

// 实时同步轮询间隔（毫秒）：报名名单/签到/车型变化需在多设备间快速同步。
const POLL_INTERVAL = 2000;

// 路线坐标点 -> 地图组件视图。
// markers 用关键途经点（起绿终红、途经橙，带名称气泡）；连线路线优先用 path（服务端算出的
// 沿道路真实坐标串），没有时用关键点的直线兜底。这样未算路也能显示，算出后自动变真实路线。
// 关键修复：路线可能横跨几十公里，固定 scale 只能看到局部一段。这里按整条线路算经纬度跨度，
// 动态给出 scale，并附带 includePoints 让微信 map 自动缩放包裹全部点。
function routeMapView(points, path) {
    const pts = Array.isArray(points) ? points : [];
    if (!pts.length) {
        return { markers: [], lines: [], includePoints: [], lat: 39.9042, lng: 116.4074, scale: 11 };
    }
    const markers = pts.map(function (p, i) {
        const isStart = i === 0;
        const isEnd = i === pts.length - 1 && pts.length > 1;
        const color = isStart ? '#2e9e5b' : (isEnd ? '#e05252' : '#ff5a1f');
        return {
            id: i + 1,
            latitude: p.lat,
            longitude: p.lng,
            callout: {
                content: (isStart ? '起点' : (isEnd ? '终点' : '途经' + i)) + (p.name ? ' · ' + p.name : ''),
                color: '#ffffff',
                bgColor: color,
                padding: 8,
                borderRadius: 8,
                display: 'ALWAYS',
                fontSize: 11,
            },
        };
    });
    // 优先用真实路线点串；无则用关键点直线兜底
    const pathPts = Array.isArray(path) ? path : [];
    const linePts = pathPts.length >= 2 ? pathPts : pts;
    const lineGeo = linePts.map(function (p) { return { latitude: p.lat, longitude: p.lng }; });
    const lines = linePts.length > 1
        ? [{ points: lineGeo, color: '#ff5a1f', width: 6, dottedLine: false, arrowLine: false }]
        : [];

    // 按整条线路算视野：经纬度跨度越大，scale 越小（视野越远）。
    let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
    for (const p of linePts) {
        if (p.lat < minLat) minLat = p.lat;
        if (p.lat > maxLat) maxLat = p.lat;
        if (p.lng < minLng) minLng = p.lng;
        if (p.lng > maxLng) maxLng = p.lng;
    }
    // 高纬地区经度1度的实际距离更短，折算成纬度等价后取较大跨度
    const midLat = (minLat + maxLat) / 2;
    const lngSpanAdj = (maxLng - minLng) * Math.max(0.4, Math.cos(midLat * Math.PI / 180));
    const span = Math.max(maxLat - minLat, lngSpanAdj);
    let scale = 13;
    if (span > 8) scale = 3;
    else if (span > 4) scale = 4;
    else if (span > 2) scale = 5;
    else if (span > 1) scale = 6;
    else if (span > 0.5) scale = 7;
    else if (span > 0.25) scale = 8;
    else if (span > 0.12) scale = 9;
    else if (span > 0.06) scale = 10;
    else if (span > 0.03) scale = 11;
    else if (span > 0.015) scale = 12;
    if (linePts.length <= 1) scale = 16; // 单点放大到街区级

    const centerLat = (minLat + maxLat) / 2;
    const centerLng = (minLng + maxLng) / 2;
    return {
        markers: markers,
        lines: lines,
        includePoints: lineGeo,
        lat: centerLat,
        lng: centerLng,
        scale: scale,
    };
}

Page({
    data: {
        rideId: '',
        fromShare: false, // 是否由好友分享卡片进入（用于展示邀请提示）
        viewState: 'loading',
        errorMessage: '',
        ride: null,
        joining: false,
        isDemo: getApp().globalData.isDemo,
        joined: false, // 当前用户是否已报名（用于报名按钮/报名动作）
        isParticipant: false, // 是否参与者（已报名 或 发起人），控制成员板块/签到可见
        currentUserId: '', // 当前用户 id，用于报名成员去重
        joiners: [], // 报名成员列表（直接展示，无需点击展开）
        ownerBikeModel: '', // 发起人的车型（具体型号）
        // 集合点名
        canCheckIn: false, // 是否已报名/发起人：报名后即可报到，发起人可随时提前或延迟出发
        checkinState: null, // 点名汇总：{ list, arrived, onway, delayed, absent, pending, total }
        myCheckStatus: '', // 当前用户自己的签到状态：'' / onway / arrived / delayed / absent(无法到达·违约终态)
        markingAbsent: false, // 「无法到达」提交防重
        // 活动结束（发起人确认后从发现页移除）
        isOwner: false, // 当前用户是否发起人
        ended: false, // 活动是否已关闭（已出发或已取消）
        cancelled: false, // 是否为取消状态（仅用于横幅文案）
        ending: false, // 结束操作中
        // 骑行路线地图缩略图 / 发起人编辑
        routeMapOpen: false,
        routeMarkers: [],
        routeLines: [],
        routeIncludePoints: [], // 让地图自动缩放包裹整条路线（长距离路线关键）
        routeCenterLat: 39.9042,
        routeCenterLng: 116.4074,
        routeScale: 13,
        routeEditing: false,
        routeDraftText: '',
        routeDraftPoints: [],
        draftMarkers: [],
        draftLines: [],
        draftIncludePoints: [],
        draftCenterLat: 39.9042,
        draftCenterLng: 116.4074,
        draftScale: 13,
        savingRoute: false,
    },

    onLoad(options) {
        this.setData({
            rideId: options.id || '',
            fromShare: options.from === 'share',
        });
        this.loadDetail();
        // 实时同步：停留页面也定时拉取签到/人数/车型的最新状态，无需返回重进。
        this._pollTimer = setInterval(() => this.pollRefresh(), POLL_INTERVAL);
    },

    onShow() {
        // 返回页面时重新加载详情，同步"活动是否已被发起人结束"的最新状态。
        // 首次 onLoad 时 viewState 还是 loading，不会重复加载。
        if (this.data.viewState === 'ready') this.loadDetail();
        if (!this._pollTimer) {
            this._pollTimer = setInterval(() => this.pollRefresh(), POLL_INTERVAL);
        }
    },

    onHide() {
        this.stopPolling();
    },

    onUnload() {
        this.stopPolling();
    },

    stopPolling() {
        if (this._pollTimer) {
            clearInterval(this._pollTimer);
            this._pollTimer = null;
        }
    },

    // 轮询刷新：只更新数据，不切换 viewState、不弹 loading，避免打断操作。
    // 仅在可签到阶段或已报名用户停留时轮询数据，其它情况轻量刷新即可。
    async pollRefresh() {
        if (!this.data.rideId || this.data.viewState !== 'ready') return;
        if (this._polling) return; // 正在轮询时跳过
        this._polling = true;
        try {
            const result = await store.getById(this.data.rideId);
            if (result && !result.error && result.data) {
                // 只在关键字段变化时更新 ride，避免无谓 setData。
                const r = result.data;
                const old = this.data.ride || {};
                const pathChanged = JSON.stringify(r.routePath || []) !== JSON.stringify(old.routePath || []);
                if (r.status !== old.status || r.joinCount !== old.joinCount ||
                    r.departAt !== old.departAt || r.ownerName !== old.ownerName || pathChanged) {
                    this.setData({ ride: r });
                    // 路线地图正打开（查看态）且真实路线刚算出：即时刷新线条为沿道路路线
                    if (pathChanged && this.data.routeMapOpen && !this.data.routeEditing) {
                        const pts = Array.isArray(r.routePoints) ? r.routePoints : [];
                        const v = routeMapView(pts, r.routePath);
                        this.setData({
                            routeMarkers: v.markers,
                            routeLines: v.lines,
                            routeIncludePoints: v.includePoints,
                            routeCenterLat: v.lat,
                            routeCenterLng: v.lng,
                            routeScale: v.scale,
                        });
                    }
                }
                await this.refreshJoined();
            }
        } catch (e) {
            // 轮询失败静默忽略，下次再来
        } finally {
            this._polling = false;
        }
    },

    // ===== 分享：邀请微信好友加入本场活动 =====
    // 好友点开卡片 -> 直达本活动详情（from=share），未登录也能先看活动，报名时再引导登录。
    buildShareInfo() {
        const ride = this.data.ride || {};
        const parts = [];
        if (ride.title) parts.push(ride.title);
        if (ride.rideDate) parts.push(ride.rideDate + (ride.meetTime ? ' ' + ride.meetTime : ''));
        if (ride.city) parts.push(ride.city);
        const title = parts.length
            ? '溜车 · ' + parts.join(' · ') + '，一起来！'
            : '溜车 · 发现一场活动，邀请你一起出发';
        return {
            title: title,
            path: '/pages/detail/detail?id=' + this.data.rideId + '&from=share',
        };
    },

    onShareAppMessage() {
        return this.buildShareInfo();
    },

    // 分享到朋友圈：query 只带 id，朋友圈卡片同样直达详情。
    onShareTimeline() {
        const info = this.buildShareInfo();
        return {
            title: info.title,
            query: 'id=' + this.data.rideId + '&from=share',
        };
    },

    loadDetail() {
        this.setData({ viewState: 'loading', errorMessage: '' });
        store.getById(this.data.rideId).then(result => {
            if (result.error) {
                this.setData({ viewState: 'error', errorMessage: result.error.message || '加载失败' });
                return;
            }
            if (!result.data) {
                this.setData({ viewState: 'error', errorMessage: '活动不存在或已被删除' });
                return;
            }
            this.setData({ ride: result.data, viewState: 'ready' });
            this.refreshJoined();
        });
    },

    // 刷新"我是否已报名"、报名成员列表；决定是否显示成员板块/签到入口。
    // 云端：并行拉取报名名单、点名记录、成员资料后再渲染，保证跨设备数据一致。
    async refreshJoined() {
        const result = await getApp().ensureSession();
        const session = result && !result.error ? result.session : null;
        const uid = session && session.user ? String(session.user.id) : '';
        this._userName = session && session.user ? (session.user.name || '摩友') : '摩友';
        const ride = this.data.ride;
        if (!ride) return;

        await Promise.all([
            riderRecords.load(),
            riderRecords.loadDeparted(),
            checkinStore.load(this.data.rideId),
        ]);
        const joinersBase = riderRecords.listJoiners(this.data.rideId, uid, ride.maxRiders);
        // 发起人自动算参加者：老数据里发起人可能没写进报名表，这里补一条，保证统一在成员列表展示。
        if (ride.ownerId && !joinersBase.some(u => String(u.id) === String(ride.ownerId))) {
            joinersBase.unshift({
                id: String(ride.ownerId),
                userId: String(ride.ownerId),
                name: ride.ownerName || '摩友',
                avatarUrl: ride.ownerAvatar || '',
                rideTitle: ride.title || '',
                rideDate: ride.rideDate || '',
                joinedAt: '',
            });
        }
        const ids = joinersBase.map(u => u.id);
        await profileStore.loadMany(ids);

        // 发起人判定：owner_id 精确匹配优先。
        // 兼容历史脏数据：部分活动发布时登录态是匿名的，owner_id 被服务端写成 'anon'，
        // 此时用「当前昵称 === 发布人快照名」兜底识别，避免发起人被当成外人、还要点报名。
        const ownerId = ride ? String(ride.ownerId || '') : '';
        const ownerIdMissing = !ownerId || ownerId === 'anon' || ownerId === 'undefined' || ownerId === 'null';
        const myName = this._userName || '';
        const isOwner = !!(ride && uid && (
            ownerId === String(uid)
            || (ownerIdMissing && myName && String(ride.ownerName || '') === myName)
        ));
        // 发起人发布时已自动写入报名名单，统一视为"已参加"：不会出现报名自己活动
        const joined = store.isJoined(uid, this.data.rideId) || isOwner;
        const isParticipant = joined || isOwner;
        // ended 统一表示"活动已关闭"：已出发或已取消都锁定报名/签到/出发操作。
        // cancelled 单独标识，仅用于展示不同的横幅文案。
        const cancelled = !!(ride && ride.status === 'cancelled');
        const ended = !!(ride && (ride.status === 'ended' || ride.status === 'cancelled'));
        const joiners = joinersBase.map(function (u) {
            const p = profileStore.get(u.id);
            const genderSymbol = profileStore.genderSymbol(p.gender);
            const genderClass = p.gender === '男' ? 'male' : (p.gender === '女' ? 'female' : 'unknown');
            const bikeModels = profileStore.normalizeBikeModels(p.bikeModels);
            return Object.assign({}, u, {
                // 昵称头像优先取云端最新资料（用户改过资料后各处一致），快照兜底。
                name: p.nickname || u.name || '摩友',
                avatarUrl: p.avatarUrl || u.avatarUrl || '',
                initial: (p.nickname || u.name || '摩').slice(0, 1),
                gender: p.gender || '',
                genderSymbol: genderSymbol,
                genderClass: genderClass,
                bikeModels: bikeModels,
                bikeModel: bikeModels.join('、'),
            });
        });
        let ownerBikeModel = '';
        const ownerInList = joiners.filter(u => String(u.id) === String(ride && ride.ownerId))[0];
        if (ownerInList) {
            ownerBikeModel = ownerInList.bikeModel || '';
        } else if (ride && ride.ownerId) {
            ownerBikeModel = profileStore.normalizeBikeModels(profileStore.get(ride.ownerId).bikeModels).join('、');
        }
        // 报名后即可报到；发起人可随时提前出发或延迟出发，不再受"满员+时间到"门槛限制。
        const canCheckIn = !ended && isParticipant;
        // 到达汇总基于全部成员：进行中实时同步，已出发展示最终状态，所有进入详情者可见。
        // joiners 直接携带 checkStatus，参加人员列表据此显示每人的到达/晚到状态。
        const checkinState = checkinStore.summary(this.data.rideId, joiners);
        const myCheckStatus = ((checkinState.list.filter(u => String(u.id) === String(uid))[0] || {}).checkStatus || '');
        this.setData({
            joined: joined,
            isOwner: isOwner,
            isParticipant: isParticipant,
            ended: ended,
            cancelled: cancelled,
            currentUserId: uid,
            joiners: checkinState.list,
            ownerBikeModel: ownerBikeModel,
            canCheckIn: canCheckIn,
            checkinState: checkinState,
            myCheckStatus: myCheckStatus,
        });

        // 超时活动即时结束补强：发起人打开/停留详情页时检测，若已超时1小时且未延迟，
        // 立刻结算并结束，不必等每小时的服务端定时任务。加载与2秒轮询都会走到这里。
        this.maybeAutoEnd(ride, isOwner, ended, session, uid);
    },

    // 超时活动即时结束：只由发起人身份触发（RLS 限制只有 owner 能改 status）。
    // 用实例锁防止 2 秒轮询并发重复写库；结算复用 store.autoEndIfOverdue（幂等）。
    async maybeAutoEnd(ride, isOwner, ended, session, uid) {
        if (!isOwner || ended || !ride || this._autoEnding || this._autoEndDone) return;
        if ((Number(ride.delayCount) || 0) > 0) return;
        const departAt = ride.departAt || '';
        if (!departAt) return;
        const start = new Date(departAt.replace(/-/g, '/')).getTime();
        if (!isFinite(start) || Date.now() - start <= 60 * 60 * 1000) return;
        this._autoEnding = true;
        try {
            const result = await store.autoEndIfOverdue(ride, session);
            if (result && !result.error) {
                this._autoEndDone = true;
                this.loadDetail(); // 结束后刷新：活动转为 ended 视图
            }
        } catch (e) {
            // 静默失败，下轮轮询重试；服务端定时任务也会兜底
        } finally {
            this._autoEnding = false;
        }
    },

    // 点击报名成员：查看对方溜车资料（含履约记录）
    openMember(event) {
        const d = event.currentTarget.dataset;
        const id = encodeURIComponent(d.id || '');
        const name = encodeURIComponent(d.name || '摩友');
        wx.navigateTo({ url: '/pages/profile/profile?id=' + id + '&name=' + name });
    },

    // ===== 骑行路线：点击查看地图缩略图，发起人可修改 =====
    openRouteMap() {
        const ride = this.data.ride || {};
        const pts = Array.isArray(ride.routePoints) ? ride.routePoints : [];
        if (!pts.length) {
            wx.showToast({ title: '该活动暂未规划地图路线', icon: 'none' });
            return;
        }
        const v = routeMapView(pts, ride.routePath);
        this.setData({
            routeMapOpen: true,
            routeEditing: false,
            routeMarkers: v.markers,
            routeLines: v.lines,
            routeIncludePoints: v.includePoints,
            routeCenterLat: v.lat,
            routeCenterLng: v.lng,
            routeScale: v.scale,
        });
    },

    closeRouteMap() {
        this.setData({ routeMapOpen: false, routeEditing: false });
    },

    noop() {},

    // 发起人进入路线编辑：把当前路线拷到草稿
    startRouteEdit() {
        if (!this.data.isOwner || this.data.ended) return;
        const ride = this.data.ride || {};
        const text = ride.route || '';
        const pts = (Array.isArray(ride.routePoints) ? ride.routePoints : []).map(function (p) {
            return { lat: p.lat, lng: p.lng, name: p.name || '' };
        });
        const v = routeMapView(pts);
        this.setData({
            routeEditing: true,
            routeDraftText: text,
            routeDraftPoints: pts,
            draftMarkers: v.markers,
            draftLines: v.lines,
            draftIncludePoints: v.includePoints,
            draftCenterLat: v.lat,
            draftCenterLng: v.lng,
            draftScale: v.scale,
        });
    },

    syncDraftMap() {
        const v = routeMapView(this.data.routeDraftPoints);
        this.setData({
            draftMarkers: v.markers,
            draftLines: v.lines,
            draftIncludePoints: v.includePoints,
            draftCenterLat: v.lat,
            draftCenterLng: v.lng,
            draftScale: v.scale,
        });
    },

    onRouteDraftText(event) {
        this.setData({ routeDraftText: event.detail.value });
    },

    // 编辑态新增途经点
    addDraftPoint() {
        const self = this;
        wx.chooseLocation({
            success(res) {
                const pts = self.data.routeDraftPoints.slice();
                pts.push({ lat: res.latitude, lng: res.longitude, name: res.name || '途经点' });
                self.setData({ routeDraftPoints: pts }, () => self.syncDraftMap());
            },
            fail(err) {
                const msg = err && err.errMsg ? err.errMsg : '';
                if (msg.indexOf('cancel') < 0) wx.showToast({ title: '选点失败，请重试', icon: 'none' });
            },
        });
    },

    removeDraftPoint(event) {
        const index = Number(event.currentTarget.dataset.index);
        const pts = this.data.routeDraftPoints.slice();
        if (!Number.isFinite(index) || index < 0 || index >= pts.length) return;
        pts.splice(index, 1);
        this.setData({ routeDraftPoints: pts }, () => this.syncDraftMap());
    },

    clearDraftPoints() {
        this.setData({ routeDraftPoints: [] }, () => this.syncDraftMap());
    },

    // 保存路线：调用数据层 updateRoute（RLS 保证只有发起人能改）
    async saveRoute() {
        if (this.data.savingRoute) return;
        const text = (this.data.routeDraftText || '').trim();
        if (!text) {
            wx.showToast({ title: '请填写路线名称', icon: 'none' });
            return;
        }
        this.setData({ savingRoute: true });
        try {
            const result = await getApp().ensureSession();
            const session = result && !result.error ? result.session : null;
            const res = await store.updateRoute(this.data.ride, session, text, this.data.routeDraftPoints);
            if (res.error) {
                wx.showToast({ title: res.error.message || '保存失败', icon: 'none' });
                this.setData({ savingRoute: false });
                return;
            }
            // 用返回结果刷新路线，关闭编辑态，重新加载详情确保数据一致
            this.setData({ savingRoute: false, routeEditing: false, routeMapOpen: false });
            wx.showToast({ title: '路线已更新', icon: 'success' });
            this.loadDetail();
        } catch (e) {
            this.setData({ savingRoute: false });
            wx.showToast({ title: '保存失败，请重试', icon: 'none' });
        }
    },

    // ===== 集合签到 =====
    // 发起人确认出发：出发后活动从发现页移除，不能再报名或点名
    confirmDepart() {
        const self = this;
        if (this.data.ended || this.data.ending) return;
        const state = this.data.checkinState || { arrived: 0, absent: 0, pending: 0 };
        const notReady = state.total - state.arrived;
        const content = notReady > 0
            ? '还有 ' + notReady + ' 人未标记到达，出发后这几位将计入违约记录（影响违约率）。仍要出发吗？'
            : '全员已到达，确认出发？出发后活动将从发现页移除。';
        wx.showModal({
            title: '确认出发',
            content: content,
            confirmText: '出发',
            confirmColor: '#ff5a1f',
            success(r) {
                if (!r.confirm) return;
                self.setData({ ending: true });
                getApp().ensureSession().then(result => {
                    const session = result && !result.error ? result.session : null;
                    if (!session) return { error: { message: '请先登录' } };
                    return store.end(self.data.ride, session);
                }).then(res => {
                    self.setData({ ending: false });
                    if (res && res.error) {
                        wx.showToast({ title: res.error.message || '出发失败', icon: 'none' });
                        return;
                    }
                    wx.showToast({ title: '已出发，一路平安', icon: 'success' });
                    self.loadDetail();
                }).catch(() => {
                    self.setData({ ending: false });
                    wx.showToast({ title: '出发失败', icon: 'none' });
                });
            },
        });
    },

    // 报名成员标记自己状态：我在路上(onway) → 我已到达(arrived)，或报晚到(delayed)。
    // 到达/晚到/无法到达是终态，锁定不可再改（到达后不能改报晚到）；在途(onway)可继续确认到达或改报晚到。
    // 发起人走 changeMemberStatus 可改任意人；这里只允许本人操作。
    // 注意：absent（无法到达）不经此方法，必须走 markCannotArrive 做违约二次确认。
    markSelfStatus(event) {
        const status = event.currentTarget.dataset.status;
        if (this.data.ended) {
            wx.showToast({ title: '已出发，状态已锁定', icon: 'none' });
            return;
        }
        const uid = String(this.data.currentUserId || '');
        if (!uid) {
            wx.showToast({ title: '请先登录', icon: 'none' });
            return;
        }
        // 终态锁定：已到达、已报晚到、已标无法到达后都不能再改
        const cur = this.data.myCheckStatus;
        if (cur === 'arrived' || cur === 'delayed' || cur === 'absent') {
            wx.showToast({ title: '已提交，状态已锁定', icon: 'none' });
            return;
        }
        // 仅接受三种合法状态；空态禁止直接标记 arrived（必须先报在途）
        let next = status;
        if (['onway', 'arrived', 'delayed'].indexOf(next) < 0) return;
        if (!cur && next === 'arrived') {
            wx.showToast({ title: '请先点「我在路上」', icon: 'none' });
            return;
        }
        const operator = { id: uid, name: this._userName || '摩友' };
        checkinStore.mark(this.data.rideId, uid, next, operator).then(() => {
            this.refreshCheckin();
            const tip = next === 'onway' ? '已报在途' : (next === 'arrived' ? '已标记到达' : '已报备晚到');
            wx.showToast({ title: tip, icon: 'success' });
        });
    },

    // 报名成员标记「无法到达」：点击即判违约、不可撤销、状态实时同步给所有人。
    // 发起人例外：标记无法到达后自动转交发起权给接任报名者；无人接手则取消活动（不计违约）。
    markCannotArrive() {
        if (this.data.ended) {
            wx.showToast({ title: '已出发，状态已锁定', icon: 'none' });
            return;
        }
        const uid = String(this.data.currentUserId || '');
        if (!uid) {
            wx.showToast({ title: '请先登录', icon: 'none' });
            return;
        }
        const cur = this.data.myCheckStatus;
        if (cur === 'arrived' || cur === 'delayed' || cur === 'absent') {
            wx.showToast({ title: '已提交，状态已锁定', icon: 'none' });
            return;
        }
        if (this.data.markingAbsent) return;
        const self = this;
        const isOwner = !!this.data.isOwner;
        // 发起人先算好接任人，用于区分弹窗文案（转交 vs 取消）。
        const successor = isOwner ? this.pickSuccessor(uid) : null;
        const content = isOwner
            ? (successor
                ? '你是发起人。标记无法到达后，本场将自动转交给 ' + (successor.name || '接任摩友') + ' 继续组织；你本人本场计违约。确认继续吗？'
                : '你是发起人，且当前没有其他摩友可接手。标记无法到达后本场活动将自动取消，所有人均不计违约。确认继续吗？')
            : '标记后将直接判定你本场违约（记入履约档案、影响履约率），且状态实时同步给所有摩友，不可撤销。确认继续吗？';
        wx.showModal({
            title: isOwner ? '发起人无法到达' : '确认无法到达',
            content: content,
            confirmText: isOwner ? '确认并转交' : '确认违约',
            confirmColor: '#e05252',
            success(res) {
                if (!res.confirm) return;
                self.setData({ markingAbsent: true });
                const operator = { id: uid, name: self._userName || '摩友' };
                // 先把本人标记 absent（对发起人同样计违约；取消场景稍后会清空结算，见下）。
                checkinStore.mark(self.data.rideId, uid, 'absent', operator).then(async () => {
                    if (isOwner) {
                        const session = await self.ensureSessionSafe();
                        if (session) {
                            if (successor) {
                                // 有接任人：转交发起权，活动继续。接任人成为新 owner。
                                await store.transferOwner(self.data.ride, session, successor);
                            } else {
                                // 无人接手：取消活动，不做任何结算 → 全体不计违约。
                                await store.cancelRide(self.data.ride, session);
                            }
                        }
                    }
                    self.setData({ markingAbsent: false });
                    self.loadDetail(); // 重新加载：发起人身份/取消状态/文案全部刷新
                    wx.showToast({
                        title: isOwner ? (successor ? '已转交给接任摩友' : '活动已取消') : '已标记无法到达',
                        icon: 'success',
                    });
                }).catch(() => {
                    self.setData({ markingAbsent: false });
                    wx.showToast({ title: '操作失败，请重试', icon: 'none' });
                });
            },
        });
    },

    // 从当前报名名单里挑接任发起人。
    // 优先级：已更新状态（在途/已到/晚到）> 仅报名但未更新；都排除发起人自己与已标"无法到达"者。
    // 同一优先级内按名单顺序取第一位（名单按加入时间排序）。
    pickSuccessor(excludeUid) {
        const list = (this.data.joiners || []).filter(u => {
            const id = String((u && (u.userId || u.id)) || '');
            return id && id !== String(excludeUid) && u.checkStatus !== 'absent' && !u.demo;
        });
        if (!list.length) return null;
        const updatedStatuses = ['onway', 'arrived', 'delayed'];
        const updated = list.filter(u => updatedStatuses.indexOf(u.checkStatus) >= 0);
        const pool = updated.length ? updated : list;
        const pick = pool[0];
        return {
            id: String(pick.userId || pick.id),
            name: pick.name || '摩友',
            avatarUrl: pick.avatarUrl || '',
        };
    },

    // 确保拿到 session，失败返回 null（不抛错）。
    async ensureSessionSafe() {
        try {
            const result = await getApp().ensureSession();
            return result && !result.error ? result.session : null;
        } catch (e) {
            return null;
        }
    },

    // 点击成员状态区：发起人进入改状态选择；其他人只读，点自己终态给提示。
    onArrivalSlot(event) {
        if (this.data.isOwner && !this.data.ended) {
            this.changeMemberStatus(event);
            return;
        }
        const d = event.currentTarget.dataset;
        const cur = this.data.myCheckStatus;
        if (String(d.id || '') === String(this.data.currentUserId) && (cur === 'arrived' || cur === 'delayed' || cur === 'absent')) {
            wx.showToast({ title: '已提交，状态已锁定，需改请联系发起人', icon: 'none' });
        }
    },

    // 发起人更改任意成员状态：已到 / 在途 / 晚到 / 无法到达(判违约) / 未到，可反复修改（不受一次机会限制）。
    changeMemberStatus(event) {
        const self = this;
        if (!this.data.isOwner) return;
        if (this.data.ended) {
            wx.showToast({ title: '已出发，状态已锁定', icon: 'none' });
            return;
        }
        const d = event.currentTarget.dataset;
        const targetId = String(d.id || '');
        const targetName = d.name || '摩友';
        if (!targetId) return;
        wx.showActionSheet({
            itemList: ['标记已到达', '标记在途', '标记晚到', '标记无法到达(判违约)', '标记为未到'],
            success(res) {
                const next = ['arrived', 'onway', 'delayed', 'absent', ''][res.tapIndex];
                const label = ['已到', '在途', '晚到', '无法到达', '未到'][res.tapIndex];
                // 发起人把成员标记为「无法到达」等同于判其违约，二次确认防误触。
                const apply = function () {
                    const operator = { id: String(self.data.currentUserId || ''), name: self._userName || '发起人' };
                    checkinStore.mark(self.data.rideId, targetId, next, operator).then(() => {
                        self.refreshCheckin();
                        wx.showToast({ title: targetName + ' · ' + label, icon: 'success' });
                    });
                };
                if (next === 'absent') {
                    wx.showModal({
                        title: '标记无法到达',
                        content: '确认将 ' + targetName + ' 标记为无法到达？本场将计其违约，状态实时同步给所有人。',
                        confirmText: '确认违约',
                        confirmColor: '#e05252',
                        success(r) { if (r.confirm) apply(); },
                    });
                } else {
                    apply();
                }
            },
        });
    },

    // 发起人延迟出发：把出发时间往后推，所有人可继续标记已到。
    delayDepart() {
        const self = this;
        if (this.data.ended || this.data.ending) return;
        wx.showActionSheet({
            itemList: ['延迟 10 分钟', '延迟 20 分钟', '延迟 30 分钟'],
            success(res) {
                const minutes = [10, 20, 30][res.tapIndex] || 10;
                self.setData({ ending: true });
                getApp().ensureSession().then(result => {
                    const session = result && !result.error ? result.session : null;
                    if (!session) return { error: { message: '请先登录' } };
                    return store.delayDeparture(self.data.ride, session, minutes);
                }).then(res2 => {
                    self.setData({ ending: false });
                    if (res2 && res2.error) {
                        wx.showToast({ title: res2.error.message || '延迟失败', icon: 'none' });
                        return;
                    }
                    wx.showToast({ title: '出发时间已延迟 ' + minutes + ' 分钟', icon: 'success' });
                    self.loadDetail();
                }).catch(() => {
                    self.setData({ ending: false });
                    wx.showToast({ title: '延迟失败', icon: 'none' });
                });
            },
        });
    },

    // 刷新点名汇总（不重新请求会话）
    refreshCheckin() {
        const state = checkinStore.summary(this.data.rideId, this.data.joiners);
        const myCheckStatus = (state.list.filter(u => String(u.id) === String(this.data.currentUserId))[0] || {}).checkStatus || '';
        this.setData({ checkinState: state, myCheckStatus: myCheckStatus });
    },

    handleRetry() {
        this.loadDetail();
    },

    // 点击集合地点：打开微信内置地图
    openLocation() {
        const ride = this.data.ride;
        if (!ride || ride.meetLat === null || ride.meetLat === undefined ||
            ride.meetLng === null || ride.meetLng === undefined) return;
        wx.openLocation({
            latitude: Number(ride.meetLat),
            longitude: Number(ride.meetLng),
            name: ride.meetPoint || '集合地点',
            address: ride.meetAddress || '',
            scale: 16,
        });
    },

    handleJoin() {
        const ride = this.data.ride;
        if (!ride || this.data.joining) return;
        if (ride.status === 'ended') {
            wx.showToast({ title: '已出发，停止报名', icon: 'none' });
            return;
        }
        if (ride.spotsLeft === 0) {
            wx.showToast({ title: '本场已满员', icon: 'none' });
            return;
        }
        const self = this;
        wx.showModal({
            title: '确认报名',
            content: '确认报名「' + ride.title + '」？报名请守约，确认后尽量到场，放鸽子会影响你的履约率哦。',
            confirmColor: '#ff5a1f',
            success: result => {
                if (result.confirm) self.doJoin();
            },
        });
    },

    doJoin() {
        this.setData({ joining: true });
        const self = this;
        getApp().ensureSession().then(result => {
            const session = result && !result.error ? result.session : null;
            if (!session || !session.user) {
                self.setData({ joining: false });
                wx.showToast({ title: '请先登录再报名', icon: 'none' });
                wx.switchTab({ url: '/pages/index/index' });
                return null;
            }
            return store.join(self.data.ride, session).then(joinResult => ({ joinResult, session }));
        }).then(res => {
            self.setData({ joining: false });
            if (!res) return;
            if (res.joinResult.error) {
                wx.showToast({ title: res.joinResult.error.message || '报名失败', icon: 'none' });
                return;
            }
            self.setData({ joined: true });
            self.loadDetail();
            wx.showToast({ title: '报名成功', icon: 'success' });
        }).catch(() => {
            self.setData({ joining: false });
            wx.showToast({ title: '报名失败', icon: 'none' });
        });
    },

    goBack() {
        wx.navigateBack();
    },
});
