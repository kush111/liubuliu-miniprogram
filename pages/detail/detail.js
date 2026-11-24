const store = require('../../utils/ride-store');
const riderRecords = require('../../utils/rider-records');
const checkinStore = require('../../utils/checkin-store');
const profileStore = require('../../utils/user-profile-store');
const sharePoster = require('../../utils/share-poster');
const routePlanner = require('../../utils/route-planner');

// 实时同步轮询间隔（毫秒）：报名名单/签到/车型变化需在多设备间快速同步。
const POLL_INTERVAL = 2000;

// 路线坐标点 -> 地图组件视图。
// markers 用关键途经点（起绿终红、途经橙，带名称气泡）；连线路线优先用 path（服务端算出的
// 沿道路真实坐标串），没有时用关键点的直线兜底。这样未算路也能显示，算出后自动变真实路线。
// 关键修复：路线可能横跨几十公里，固定 scale 只能看到局部一段。这里按整条线路算经纬度跨度，
// 动态给出 scale，并附带 includePoints 让微信 map 自动缩放包裹全部点。
function routeMapView(points, path) {
    const pts = Array.isArray(points) ? points : [];
    const pathPts = Array.isArray(path) ? path : [];
    // 优先用真实沿路坐标串；没有则用关键点直线兜底。
    // 注意：老数据的 route_points 可能为空但 route_path 已算好，此时仍能画曲线，不能被 pts 为空挡住。
    const linePts = pathPts.length >= 2 ? pathPts : pts;
    if (!linePts.length && !pts.length) {
        return { markers: [], lines: [], includePoints: [], lat: 39.9042, lng: 116.4074, scale: 11 };
    }
    // 标记点：优先用关键点（含起终点名称）；只有真实路线时用其首尾生成简化标记。
    let markerSrc = pts;
    if (!markerSrc.length && pathPts.length >= 2) {
        markerSrc = [
            { lat: pathPts[0].lat, lng: pathPts[0].lng, name: '' },
            { lat: pathPts[pathPts.length - 1].lat, lng: pathPts[pathPts.length - 1].lng, name: '' },
        ];
    }
    const markers = markerSrc.map(function (p, i) {
        const isStart = i === 0;
        const isEnd = i === markerSrc.length - 1 && markerSrc.length > 1;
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
    const lineGeo = linePts.map(function (p) { return { latitude: p.lat, longitude: p.lng }; });
    // 真实路线用橙红实线；尚未算好时用关键点虚线示意，避免把临时直线误当成最终路线。
    const isRealPath = pathPts.length >= 2;
    const lines = linePts.length > 1
        ? [{ points: lineGeo, color: isRealPath ? '#ff5a1f' : '#ff9a6b', width: isRealPath ? 6 : 4, dottedLine: !isRealPath, arrowLine: false }]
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
        // 活动整体状态总览（hero 右侧仪表）：报名中 / 点名中 / 已出发 / 已取消
        activityStatus: null,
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
        myCheckStatus: '', // 自己的签到状态：''未到 → onway在途 → arrived已到 / delayed晚到；delayed 仍可转 arrived；arrived/absent 为终态
        markingAbsent: false, // 「无法到达」提交防重
        absentConfirmOpen: false, // 自定义「无法到达/取消活动」确认弹层是否显示
        absentConfirmTitle: '', // 确认弹层标题
        absentConfirmText: '', // 确认弹层文案（发起人转交/取消 vs 普通成员违约）
        absentConfirmBtn: '', // 确认弹层按钮文案
        absentConfirmTheme: 'danger', // 弹层主题：danger(红·违约/取消) / primary(橙·出发/报名)
        absentConfirmIcon: '✕', // 弹层图标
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
        routeDraftPath: [],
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
                // getById → listAll 已经刷新过报名名单/结算缓存，这里跳过重复拉取。
                await this.refreshJoined({ rosterReady: true });
            }
        } catch (e) {
            // 轮询失败静默忽略，下次再来
        } finally {
            this._polling = false;
        }
    },

    // ===== 分享：邀请微信好友加入本场活动 =====
    // 好友点开卡片 -> 直达本活动详情（from=share），未登录也能先看活动，报名时再引导登录。
    // 分享标题用通用邀约文案，不拼接活动名；具体是哪场活动由封面海报展示。
    buildShareTitle() {
        return '找到同路的骑友，一起出发';
    },

    buildShareInfo() {
        const ride = this.data.ride || {};
        return {
            title: this.buildShareTitle(),
            path: '/pages/detail/detail?id=' + this.data.rideId + '&from=share',
            imageUrl: sharePoster.get(this.data.rideId) || undefined,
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
        // 每次重新加载都释放「无法到达」提交锁，避免上次异常遗留导致按钮永久无响应。
        this.setData({ viewState: 'loading', errorMessage: '', markingAbsent: false });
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
            // 预生成当前活动的分享封面海报，好友分享卡片显示活动本身。
            try { sharePoster.prime([result.data], this, 'sharePoster'); } catch (e) { /* 海报失败不影响详情 */ }
            this.refreshJoined();
        });
    },

    // 刷新"我是否已报名"、报名成员列表；决定是否显示成员板块/签到入口。
    // 云端：并行拉取报名名单、点名记录、成员资料后再渲染，保证跨设备数据一致。
    // opts.rosterReady=true（轮询路径）：调用方 getById 已通过 ensureRoster 拉过名单/结算，
    //   这里跳过重复拉取，只拉点名与资料，减少每 2 秒的冗余请求。
    async refreshJoined(opts) {
        const rosterReady = !!(opts && opts.rosterReady);
        let result = await getApp().ensureSession();
        let session = result && !result.error ? result.session : null;
        // 分享链接直达详情页（from=share）属于冷启动，SDK 会话可能晚于页面就绪。
        // 首次为空时短暂等待后重试一次，避免把已报名用户误判为未报名（满员时无法操作）。
        if (!session) {
            await new Promise(resolve => setTimeout(resolve, 300));
            result = await getApp().ensureSession();
            session = result && !result.error ? result.session : null;
        }
        const uid = session && session.user ? String(session.user.id) : '';
        this._userName = session && session.user ? (session.user.name || '摩友') : '摩友';
        const ride = this.data.ride;
        if (!ride) return;

        if (rosterReady) {
            await checkinStore.load(this.data.rideId);
        } else {
            await Promise.all([
                riderRecords.load(),
                riderRecords.loadDeparted(),
                checkinStore.load(this.data.rideId),
            ]);
        }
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

        // 轮询每 2 秒触发一次：先用轻量签名比对，只有成员/签到/身份等关键状态真正变化
        // 才 setData，避免无变化时全量重建 joiners 对象数组引发的重渲染（setData 跨线程开销大）。
        const patch = {
            activityStatus: this.buildActivityStatus(ride, ended, cancelled, checkinState),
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
        };
        if (!rosterReady || this._joinedSignature(patch) !== this._lastJoinedSignature) {
            this._lastJoinedSignature = this._joinedSignature(patch);
            this.setData(patch);
        }

        // 超时活动即时结束补强：发起人打开/停留详情页时检测，若已超时1小时且未延迟，
        // 立刻结算并结束，不必等每小时的服务端定时任务。加载与2秒轮询都会走到这里。
        this.maybeAutoEnd(ride, isOwner, ended, session, uid);
    },

    // 活动整体状态总览：把活动生命周期 + 点名进度压成一个对象，供 hero 右侧仪表展示。
    // 全部读已算好的字段，不额外请求、不改状态机。优先级：已取消 > 已出发 > 点名中 > 报名中。
    // 进度条格数跟随实时人数：≤8 人一人一格，>8 人按比例压缩到 8 格（绿=已到/履约，蓝=在途，橙=晚到，红=违约）。
    buildActivityStatus(ride, ended, cancelled, cs) {
        const r = ride || {};
        const s = cs || { arrived: 0, onway: 0, delayed: 0, absent: 0, pending: 0, total: 0 };
        const total = Math.max(0, Number(s.total) || 0);
        const cap = Math.max(0, Number(r.maxRiders) || 0);
        const arrived = Number(s.arrived) || 0;
        const onway = Number(s.onway) || 0;
        const delayed = Number(s.delayed) || 0;
        const absent = Number(s.absent) || 0;
        const pending = Math.max(0, total - arrived - onway - delayed - absent);
        const MAX_SEG = 8;

        // 格数跟随实时人数（denom）：人数 ≤ 8 时一人一格，超过 8 人按比例压缩到 8 格。
        // 把若干 {count,tone} 按 denom 归一到实际格数 n；parts 未覆盖的剩余格用 idle 补齐。
        // 返回对象数组带 k 索引，WXML 可直接 wx:key="k"，避免重复字符串键告警。
        // 配色语义：done=绿(已到/履约)、onway=蓝(在途)、warn=橙(晚到)、bad=红(违约)、idle=灰(未确认)。
        const segsOf = function (parts, denom) {
            const d = Math.max(0, Number(denom) || 0);
            const n = Math.min(d, MAX_SEG);
            if (n <= 0) return [];
            const segs = [];
            let acc = 0;
            parts.forEach(function (p) {
                const from = Math.round(acc / d * n);
                acc += Math.max(0, p.count);
                const to = Math.round(acc / d * n);
                for (let i = from; i < to && i < n; i++) segs[i] = p.tone;
            });
            while (segs.length < n) segs.push('idle');
            return segs.slice(0, n).map(function (tone, i) { return { k: i, tone: tone }; });
        };

        // 已取消：红色状态 + 说明，无进度条。
        if (cancelled) {
            return {
                tone: 'cancelled', label: '已取消', headline: '活动已取消',
                sub: '已停止报名 · 不计违约', showFigure: false, segs: [],
            };
        }
        // 已出发：以「履约人数/总人数」呈现，未到者计违约（红格）。
        if (ended) {
            const breach = Math.max(0, total - arrived);
            return {
                tone: 'ended', label: '已出发',
                figure: String(arrived), unit: '/' + total + ' 履约',
                sub: breach > 0 ? (breach + ' 人违约') : '全员履约',
                showFigure: true,
                segs: segsOf([{ count: arrived, tone: 'done' }, { count: breach, tone: 'bad' }], total),
            };
        }
        // 进行中且已有签到动作：点名中，展示已到进度 + 细分。
        const checkinStarted = (arrived + onway + delayed + absent) > 0;
        if (checkinStarted) {
            const subs = [];
            if (onway) subs.push('在途' + onway);
            if (delayed) subs.push('晚到' + delayed);
            if (absent) subs.push('违约' + absent);
            if (pending) subs.push('未确认' + pending);
            return {
                tone: 'checkin', label: '点名中',
                figure: String(arrived), unit: '/' + total + ' 已到',
                sub: subs.join(' · ') || '等待队友确认',
                showFigure: true,
                // 在途单独用蓝格（onway），晚到用橙格（warn），违约红格，已到绿格。
                segs: segsOf([
                    { count: arrived, tone: 'done' },
                    { count: onway, tone: 'onway' },
                    { count: delayed, tone: 'warn' },
                    { count: absent, tone: 'bad' },
                ], total),
            };
        }
        // 进行中且无人签到：报名中，展示报名人数/上限。
        const joined = Math.max(0, Number(r.joinCount) || 0);
        return {
            tone: 'signup', label: '报名中',
            figure: String(joined), unit: '/' + cap + ' 报名',
            sub: cap > 0 && joined >= cap ? '已满员' : '等待集合',
            showFigure: true,
            // 格数跟随实时报名人数（不是上限）：5 人报名就亮 5 格，超过 8 人按比例压到 8 格。
            segs: segsOf([{ count: joined, tone: 'done' }], joined),
        };
    },

    // 生成成员/签到视图的轻量签名：只取影响渲染的字段，避免对象引用不同被误判为变化。
    // 轮询时用它跳过无变化的 setData（每 2 秒一次，省下大量跨线程数据拷贝与重渲染）。
    _joinedSignature(p) {
        const members = (p.joiners || []).map(u => [
            u.id, u.name, u.avatarUrl, u.genderClass, u.bikeModel, u.checkStatus, u.checkBy,
        ].join('~')).join('|');
        const a = p.activityStatus || {};
        return [p.joined, p.isOwner, p.isParticipant, p.ended, p.cancelled, p.currentUserId,
            p.ownerBikeModel, p.canCheckIn, p.myCheckStatus, p.checkinState && p.checkinState.allArrived,
            (p.checkinState && [p.checkinState.arrived, p.checkinState.onway, p.checkinState.delayed,
                p.checkinState.absent, p.checkinState.pending, p.checkinState.total].join(',')),
            a.tone, a.figure, a.sub,
            (a.segs || []).map(function (x) { return x.tone; }).join(''), members].join('#');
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

    // 点击报名成员：查看对方溜车资料（含活动记录）
    openMember(event) {
        const d = event.currentTarget.dataset;
        const memberId = d.id || '';
        const id = encodeURIComponent(memberId);
        const name = encodeURIComponent(d.name || '摩友');
        // 头像可能只在报名快照里、云端资料尚无，用两条兜底传给资料页：
        // 1) 全局临时缓存（base64 太长，不适合塞进 url 参数）；
        // 2) 直接种进资料层缓存——即使 globalData 被页面重建/热更新清掉也能显示。
        // 两条路都只传"可用头像"，过滤 wxfile:// / http://tmp/ 这类跨页面即失效的临时路径。
        const member = (this.data.joiners || []).filter(u => String(u.id) === String(memberId))[0];
        if (member && profileStore.isUsableAvatar(member.avatarUrl)) {
            const app = getApp();
            if (!app.globalData.memberAvatarHints) app.globalData.memberAvatarHints = {};
            app.globalData.memberAvatarHints[memberId] = member.avatarUrl;
            profileStore.seedAvatar(memberId, member.avatarUrl);
        }
        wx.navigateTo({ url: '/pages/profile/profile?id=' + id + '&name=' + name });
    },

    // ===== 骑行路线：点击查看地图缩略图，发起人可修改 =====
    openRouteMap() {
        const ride = this.data.ride || {};
        const pts = Array.isArray(ride.routePoints) ? ride.routePoints : [];
        const path = Array.isArray(ride.routePath) ? ride.routePath : [];
        // 关键点或真实路线任一有值即可打开；老数据可能只有 route_path 没有 route_points。
        if (!pts.length && path.length < 2) {
            wx.showToast({ title: '该活动暂未规划地图路线', icon: 'none' });
            return;
        }
        const v = routeMapView(pts, path);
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

    // 导出路线到高德地图：微信禁止小程序主动拉起外部 App，故生成高德 URI 导航链接复制到剪贴板，
    // 用户粘贴到浏览器打开即可唤起高德 App 按这条路线导航。坐标本就是 GCJ-02，与高德 coordinate=gaode 匹配。
    openInAmap() {
        const ride = this.data.ride || {};
        const pts = Array.isArray(ride.routePoints) ? ride.routePoints : [];
        const usable = pts.filter(function (p) {
            return p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng));
        });
        if (usable.length < 2) {
            wx.showToast({ title: '该活动路线点不足，无法导出', icon: 'none' });
            return;
        }
        const fmt = function (p) {
            return Number(p.lng) + ',' + Number(p.lat) + (p.name ? ',' + encodeURIComponent(p.name) : '');
        };
        const first = usable[0];
        const last = usable[usable.length - 1];
        const mids = usable.slice(1, -1);
        // 高德 URI API 导航：from/to 为起终点，via 为途经点（多个用 | 分隔），callnative=1 尝试唤起 App。
        let url = 'https://uri.amap.com/navigation?from=' + fmt(first) + '&to=' + fmt(last)
            + '&mode=car&policy=1&src=liubuliu&coordinate=gaode&callnative=1';
        if (mids.length) {
            url += '&via=' + mids.map(fmt).join('|');
        }
        wx.setClipboardData({
            data: url,
            success: function () {
                wx.showModal({
                    title: '路线链接已复制',
                    content: '这是含全部途经点的高德导航链接，粘贴到浏览器打开即可按整条路线导航。若只需到集合点，点「打开地图导航」可一步打开。',
                    showCancel: false,
                    confirmText: '知道了',
                });
            },
        });
    },

    // 一键打开地图导航：wx.openLocation 打开微信内置地图，用户在地图里点「导航」即可唤起手机自带地图 App。
    // 微信不允许小程序直接拉起任何外部 App（高德/百度/苹果都不行），这是真机唯一可靠的「一步打开地图」路径。
    openMapNav() {
        const ride = this.data.ride || {};
        let lat = ride.meetLat;
        let lng = ride.meetLng;
        let name = ride.meetPoint || '集合地点';
        let address = ride.meetAddress || '';
        // 老活动可能没有独立集合点坐标，用路线首点兜底。
        if (lat === null || lat === undefined || lng === null || lng === undefined) {
            const pts = Array.isArray(ride.routePoints) ? ride.routePoints : [];
            if (!pts.length || !pts[0]) {
                wx.showToast({ title: '暂无可导航的位置', icon: 'none' });
                return;
            }
            lat = pts[0].lat;
            lng = pts[0].lng;
            name = pts[0].name || '路线起点';
        }
        wx.openLocation({
            latitude: Number(lat),
            longitude: Number(lng),
            name: name,
            address: address,
            scale: 16,
        });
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
        const draftPath = Array.isArray(ride.routePath) ? ride.routePath : [];
        const v = routeMapView(pts, draftPath);
        this.setData({
            routeEditing: true,
            routeDraftText: text,
            routeDraftPoints: pts,
            routeDraftPath: draftPath,
            draftMarkers: v.markers,
            draftLines: v.lines,
            draftIncludePoints: v.includePoints,
            draftCenterLat: v.lat,
            draftCenterLng: v.lng,
            draftScale: v.scale,
        });
    },

    syncDraftMap() {
        const v = routeMapView(this.data.routeDraftPoints, this.data.routeDraftPath || []);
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
                // 关键点变了，旧曲线失效：先回退直线，保存时再重算
                self.setData({ routeDraftPoints: pts, routeDraftPath: [] }, () => self.syncDraftMap());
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
        this.setData({ routeDraftPoints: pts, routeDraftPath: [] }, () => this.syncDraftMap());
    },

    clearDraftPoints() {
        this.setData({ routeDraftPoints: [], routeDraftPath: [] }, () => this.syncDraftMap());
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
            // 先即时算真实道路曲线，保存时一起写回；失败则 path 为空，保留服务端已算的旧曲线。
            const path = await routePlanner.planRoute(this.data.routeDraftPoints);
            const res = await store.updateRoute(this.data.ride, session, text, this.data.routeDraftPoints, path);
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
        // 用页面内自定义确认弹层（真机 wx.showModal 偶发不弹）。
        self._absentCtx = { mode: 'depart' };
        self.setData({
            absentConfirmOpen: true,
            absentConfirmTitle: '确认出发',
            absentConfirmText: content,
            absentConfirmBtn: '出发',
            absentConfirmTheme: 'primary',
            absentConfirmIcon: '🏍',
        });
    },

    // 报名成员标记自己状态。转移表（本人操作）：
    //   未到('') → 在途(onway) → 已到(arrived) / 晚到(delayed)
    //   晚到(delayed) → 已到(arrived)（晚到后随时可确认到达）
    //   已到(arrived) / 无法到达(absent) 为终态，锁定不可再改。
    // 关键：晚到只能从在途进入；未到状态不能直接点晚到，必须先报在途。
    // 发起人走 changeMemberStatus 可改任意人（含任意状态跳转）；这里只允许本人按转移表操作。
    // 注意：absent（无法到达）不经此方法，必须走 markCannotArrive 做违约二次确认。
    markSelfStatus(event) {
        const status = event.currentTarget.dataset.status;
        if (this.data.ended) {
            wx.showToast({ title: this.data.cancelled ? '活动已取消，状态已锁定' : '已出发，状态已锁定', icon: 'none' });
            return;
        }
        const uid = String(this.data.currentUserId || '');
        if (!uid) {
            wx.showToast({ title: '请先登录', icon: 'none' });
            return;
        }
        const cur = this.data.myCheckStatus || '';
        const next = status;
        if (['onway', 'arrived', 'delayed'].indexOf(next) < 0) return;
        // 终态：已到 / 无法到达，直接锁定
        if (cur === 'arrived' || cur === 'absent') {
            wx.showToast({ title: '已提交，状态已锁定', icon: 'none' });
            return;
        }
        // 合法转移：''→onway；onway→arrived/delayed；delayed→arrived。
        // 晚到只能从在途进入，未到状态点晚到会被拦下并给出提示。
        const allowed = {
            '': ['onway'],
            'onway': ['arrived', 'delayed'],
            'delayed': ['arrived'],
        };
        if ((allowed[cur] || []).indexOf(next) < 0) {
            const tip = next === 'delayed'
                ? (cur === 'delayed' ? '已报晚到，请点「我已到达」确认' : '请先点「我在路上」再报晚到')
                : (next === 'arrived' ? '请先点「我在路上」' : '状态已锁定');
            wx.showToast({ title: tip, icon: 'none' });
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
        // 点击自检：真机上轻震一下，确认事件确实被接收（弹窗未出现时可据此判断是代码未更新还是逻辑拦截）。
        try { wx.vibrateShort({ type: 'light', fail() {} }); } catch (e) {}
        console.log('[溜车] markCannotArrive tapped, ended=', this.data.ended, 'uid=', this.data.currentUserId, 'cur=', this.data.myCheckStatus, 'marking=', this.data.markingAbsent);
        if (this.data.ended) {
            wx.showToast({ title: this.data.cancelled ? '活动已取消，状态已锁定' : '已出发，状态已锁定', icon: 'none' });
            return;
        }
        const uid = String(this.data.currentUserId || '');
        if (!uid) {
            wx.showToast({ title: '请先登录', icon: 'none' });
            return;
        }
        const cur = this.data.myCheckStatus;
        const isOwner = !!this.data.isOwner;
        // 发起人可在任意本人状态下发起转交/取消（这是发起权处置，不是普通签到终态）；
        // 普通成员仅 arrived（已到）/absent（违约）锁定；delayed（晚到）可改判无法到达。
        if (!isOwner && (cur === 'arrived' || cur === 'absent')) {
            wx.showToast({ title: '已到或已判违约，状态已锁定', icon: 'none' });
            return;
        }
        if (this.data.markingAbsent) {
            wx.showToast({ title: '正在提交，请稍候', icon: 'none' });
            return;
        }
        // 发起人先算好接任人，用于区分弹窗文案（转交 vs 取消）。
        const successor = isOwner ? this.pickSuccessor(uid) : null;
        const content = isOwner
            ? (successor
                ? '你是发起人。标记无法到达后，本场将自动转交给 ' + (successor.name || '接任摩友') + ' 继续组织；你本人本场计违约。确认继续吗？'
                : '当前没有其他摩友可接手。确认后本场活动将取消，所有人均不计违约。你仍可随时重新发起新的溜车。确认取消吗？')
            : '标记后将直接判定你本场违约（记入履约档案、影响履约率），且状态实时同步给所有摩友，不可撤销。确认继续吗？';
        const title = isOwner ? (successor ? '发起人无法到达' : '取消本场活动') : '确认无法到达';
        const confirmText = isOwner ? (successor ? '确认并转交' : '确认取消活动') : '确认违约';
        // 用页面内自定义确认弹层替代 wx.showModal：真机上原生 modal 偶发不弹出，
        // 自定义弹层由 setData 驱动，必定可见。上下文存实例，确认时复用。
        this._absentCtx = { uid: uid, cur: cur, isOwner: isOwner, successor: successor };
        this.setData({
            absentConfirmOpen: true,
            absentConfirmTitle: title,
            absentConfirmText: content,
            absentConfirmBtn: confirmText,
            absentConfirmTheme: 'danger',
            absentConfirmIcon: '✕',
        });
    },

    // 关闭「无法到达 / 取消活动」确认弹层
    cancelAbsent() {
        this.setData({ absentConfirmOpen: false });
    },

    // 确认「无法到达」：有接任人则转交，无人接手则取消活动，普通成员判违约
    confirmAbsent() {
        const ctx = this._absentCtx || {};
        this.setData({ absentConfirmOpen: false });

        // 模式：发起人确认出发。沿用原 showModal success 里的写库逻辑。
        if (ctx.mode === 'depart') {
            const self = this;
            if (self.data.ended || self.data.ending) return;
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
            return;
        }

        // 模式：报名成员确认报名。
        if (ctx.mode === 'join') {
            this.doJoin();
            return;
        }

        // 模式二：发起人标记「其他成员」无法到达（不涉本人状态/转交/取消，仅判该成员违约）。
        if (ctx.mode === 'member') {
            const targetId = String(ctx.targetId || '');
            if (!targetId) return;
            const operator = { id: String(this.data.currentUserId || ''), name: this._userName || '发起人' };
            checkinStore.mark(this.data.rideId, targetId, ctx.next || 'absent', operator).then(() => {
                this.refreshCheckin();
                wx.showToast({ title: ctx.targetName + ' · ' + (ctx.label || '无法到达'), icon: 'success' });
            }).catch(() => {
                wx.showToast({ title: '操作失败，请重试', icon: 'none' });
            });
            return;
        }
        const uid = ctx.uid || String(this.data.currentUserId || '');
        const cur = ctx.cur || this.data.myCheckStatus;
        const isOwner = !!ctx.isOwner;
        const successor = ctx.successor || null;
        if (this.data.markingAbsent) {
            wx.showToast({ title: '正在提交，请稍候', icon: 'none' });
            return;
        }
        const self = this;
        self.setData({ markingAbsent: true });
        const operator = { id: uid, name: self._userName || '摩友' };
        (async () => {
            // 发起人必须先拿到 session 才动数据：拿不到就直接失败，绝不留下
            // 「本人已标违约、活动却没转交也没取消」的卡死态。
            let session = null;
            if (isOwner) {
                session = await self.ensureSessionSafe();
                if (!session) {
                    wx.showToast({ title: '登录状态失效，请重新进入后再试', icon: 'none' });
                    self.setData({ markingAbsent: false });
                    return;
                }
            }
            // 先标本人 absent：普通成员即终态违约；发起人若随后转交，本人仍计违约；
            // 若随后取消，活动不写 departed，故该 absent 不进入履约率分母。
            await checkinStore.mark(self.data.rideId, uid, 'absent', operator);
            if (isOwner) {
                const result = successor
                    ? await store.transferOwner(self.data.ride, session, successor)
                    : await store.cancelRide(self.data.ride, session);
                if (!result || result.error) {
                    // 转交/取消失败：把本人状态回滚到操作前，交还操作权，避免卡死。
                    await checkinStore.mark(self.data.rideId, uid, cur, operator);
                    self.setData({ markingAbsent: false });
                    self.refreshCheckin();
                    wx.showToast({
                        title: (result && result.error && result.error.message) || '操作失败，请重试',
                        icon: 'none',
                    });
                    return;
                }
            }
            self.setData({ markingAbsent: false });
            self.loadDetail(); // 重新加载：发起人身份/取消状态/文案全部刷新
            wx.showToast({
                title: isOwner ? (successor ? '已转交给接任摩友' : '活动已取消，可随时重新发起') : '已标记无法到达',
                icon: 'success',
            });
        })().catch(() => {
            // 任何一步抛错：尽力回滚本人标记；无论回滚成功与否都必须释放防重锁，
            // 否则 markingAbsent 会永久卡在 true，之后每次点击都被静默忽略（看似没反应）。
            Promise.resolve(checkinStore.mark(self.data.rideId, uid, cur, operator))
                .catch(() => {})
                .then(() => {
                    self.setData({ markingAbsent: false });
                    self.refreshCheckin();
                });
            wx.showToast({ title: '操作失败，请重试', icon: 'none' });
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
        // 本人终态（已到/无法到达）锁定；晚到非终态，点徽标可引导去确认到达。
        if (String(d.id || '') === String(this.data.currentUserId)) {
            if (cur === 'arrived' || cur === 'absent') {
                wx.showToast({ title: '已提交，状态已锁定，需改请联系发起人', icon: 'none' });
            } else if (cur === 'delayed') {
                wx.showToast({ title: '已报晚到，点底部「我已到达」可确认到达', icon: 'none' });
            }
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
                if (typeof res.tapIndex !== 'number' || res.tapIndex < 0) return;
                const next = ['arrived', 'onway', 'delayed', 'absent', ''][res.tapIndex];
                const label = ['已到', '在途', '晚到', '无法到达', '未到'][res.tapIndex];
                // 发起人不能通过「改成员状态」把自己标成无法到达：那会绕过转交/取消，
                // 留下活动无人接手却仍进行中的卡死态。这里直接转到专门的处置流程，
                // 由 markCannotArrive 统一做二次确认 + 转交/取消 + 失败回滚。
                if (next === 'absent' && String(targetId) === String(self.data.currentUserId || '')) {
                    self.markCannotArrive();
                    return;
                }
                // 发起人把成员标记为「无法到达」等同于判其违约，二次确认防误触。
                const apply = function () {
                    const operator = { id: String(self.data.currentUserId || ''), name: self._userName || '发起人' };
                    checkinStore.mark(self.data.rideId, targetId, next, operator).then(() => {
                        self.refreshCheckin();
                        wx.showToast({ title: targetName + ' · ' + label, icon: 'success' });
                    });
                };
                if (next === 'absent') {
                    // 复用页面内自定义确认弹层（真机上 wx.showModal 偶发不弹出）。
                    self._absentCtx = {
                        mode: 'member',
                        targetId: targetId,
                        targetName: targetName,
                        next: next,
                        label: label,
                    };
                    self.setData({
                        absentConfirmOpen: true,
                        absentConfirmTitle: '标记无法到达',
                        absentConfirmText: '确认将 ' + targetName + ' 标记为无法到达？本场将计其违约，状态实时同步给所有人。',
                        absentConfirmBtn: '确认违约',
                        absentConfirmTheme: 'danger',
                        absentConfirmIcon: '✕',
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
        if (ride.status === 'ended' || ride.status === 'cancelled') {
            wx.showToast({ title: ride.status === 'cancelled' ? '活动已取消，停止报名' : '已出发，停止报名', icon: 'none' });
            return;
        }
        if (ride.spotsLeft === 0) {
            wx.showToast({ title: '本场已满员', icon: 'none' });
            return;
        }
        this._absentCtx = { mode: 'join' };
        this.setData({
            absentConfirmOpen: true,
            absentConfirmTitle: '确认报名',
            absentConfirmText: '确认报名「' + ride.title + '」？报名请守约，确认后尽量到场，放鸽子会影响你的履约率哦。',
            absentConfirmBtn: '确认报名',
            absentConfirmTheme: 'primary',
            absentConfirmIcon: '🏍',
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
