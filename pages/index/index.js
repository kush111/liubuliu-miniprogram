const store = require('../../utils/ride-store');
const cityStore = require('../../utils/city-store');
const weatherStore = require('../../utils/weather-store');
const riderRecords = require('../../utils/rider-records');
const profileStore = require('../../utils/user-profile-store');
const sharePoster = require('../../utils/share-poster');
const avatarUtil = require('../../utils/avatar-util');

// 卡片上最多展示的参加者头像数量，超出部分用 +N 表示。
const MAX_AVATARS = 6;

// 首次登录承诺弹窗：本地记住已确认，仅首次弹出一次。
const PLEDGE_KEY = 'liuche_pledge_ack_v1';

// 取某场活动的参加者头像（发起人自动算参加者），男女用 genderClass 区分颜色。
function memberAvatarsOf(ride) {
    if (!ride) return { memberAvatars: [], memberExtra: 0, memberTotal: 0 };
    const joiners = riderRecords.listJoiners(ride.id, '', ride.maxRiders).slice();
    if (ride.ownerId && !joiners.some(u => String(u.id) === String(ride.ownerId))) {
        joiners.unshift({
            id: String(ride.ownerId),
            name: ride.ownerName || '摩友',
            avatarUrl: ride.ownerAvatar || '',
        });
    }
    const list = joiners.map(function (u) {
        const p = profileStore.get(u.id);
        const genderSymbol = profileStore.genderSymbol(p.gender);
        const genderClass = p.gender === '男' ? 'male' : (p.gender === '女' ? 'female' : 'unknown');
        const name = p.nickname || u.name || '摩友';
        const avatarUrl = p.avatarUrl || u.avatarUrl || '';
        return {
            id: u.id,
            name: name,
            avatarUrl: avatarUrl,
            initial: genderSymbol || name.slice(0, 1),
            genderClass: genderClass,
        };
    });
    return {
        memberAvatars: list.slice(0, MAX_AVATARS),
        memberExtra: Math.max(0, list.length - MAX_AVATARS),
        memberTotal: list.length,
    };
}

const WEEK_NAMES = ['日', '一', '二', '三', '四', '五', '六'];
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];

function pad2(n) {
    return String(n).padStart(2, '0');
}

function ymd(y, m, d) {
    return y + '-' + pad2(m) + '-' + pad2(d);
}

function todayParts() {
    const n = new Date();
    return { y: n.getFullYear(), m: n.getMonth() + 1, d: n.getDate() };
}

function monthIdx(y, m) {
    return y * 12 + (m - 1);
}

// 首页顶部日期条：只显示今天起 5 天（今天/明天/后天…），第 6 格为日历入口自选更远日期。
// "全部"不放日期条，改由月历弹层底部的「查看全部」进入，避免条目过多。
function buildDateOptions() {
    const out = [];
    const t = todayParts();
    const base = new Date(t.y, t.m - 1, t.d);
    for (let i = 0; i < 5; i++) {
        const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + i);
        out.push({
            key: ymd(d.getFullYear(), d.getMonth() + 1, d.getDate()),
            day: pad2(d.getDate()),
            month: d.getMonth() + 1,
            week: '周' + WEEK_NAMES[d.getDay()],
            label: i === 0 ? '今天' : (i === 1 ? '明天' : (i === 2 ? '后天' : '')),
        });
    }
    return out;
}

// 月历弹层：生成某月格子（周一起始），今天之前的日子禁选。
function buildMonthCells(y, m, selected) {
    const t = todayParts();
    const todayStr = ymd(t.y, t.m, t.d);
    const first = (new Date(y, m - 1, 1).getDay() + 6) % 7;
    const total = new Date(y, m, 0).getDate();
    const cells = [];
    for (let i = 0; i < first; i++) cells.push({ empty: true, key: 'e' + i });
    for (let d = 1; d <= total; d++) {
        const value = ymd(y, m, d);
        cells.push({
            empty: false,
            key: value,
            day: d,
            date: value,
            disabled: value < todayStr,
            selected: value === selected,
        });
    }
    return cells;
}

// 把 yyyy-mm-dd 拆成分段展示字段 + 相对日期，供卡片醒目显示与按日期筛选。
// 所有派生字段在 JS 侧算好，WXML 只做展示（小程序模板不支持复杂日期运算）。
function decorateDate(str) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str || '');
    if (!m) {
        return { dateDay: '--', dateMonth: '', dateWeek: '', dateLabel: '', dateDiff: 9999, dateWeekend: false };
    }
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const da = Number(m[3]);
    const target = new Date(y, mo - 1, da);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const diff = Math.round((target.getTime() - today.getTime()) / 86400000);
    const dow = target.getDay();
    let label = '';
    if (diff === 0) label = '今天';
    else if (diff === 1) label = '明天';
    else if (diff === 2) label = '后天';
    else if (diff > 2 && diff <= 7) label = diff + ' 天后';
    else if (diff < 0) label = '已过期';
    return {
        dateDay: String(da).padStart(2, '0'),
        dateMonth: mo,
        dateWeek: '周' + WEEK_NAMES[dow],
        dateLabel: label,
        dateDiff: diff,
        dateWeekend: dow === 0 || dow === 6,
    };
}

Page({
    data: {
        authState: 'checking', // checking / signed-out / signed-in
        viewState: 'loading', // loading / empty / error / ready
        errorMessage: '',
        rides: [], // 当前城市筛选后的活动
        allRides: [], // 全部活动
        currentCity: cityStore.getCurrentCity() || cityStore.NATIONWIDE,
        // 日期筛选：日期条显示今天起 5 天，第 6 格日历入口；默认看全部，可按具体日期筛选
        dateFilter: 'all',
        dateOptions: buildDateOptions(),
        // 月历弹层：可选日期条之外的更远日期 / 查看全部
        calendarOpen: false,
        weekLabels: WEEK_LABELS,
        calYear: 0,
        calMonth: 0,
        calTitle: '',
        calDays: [],
        calCanPrev: false,
        calCanNext: false,
        isDemo: getApp().globalData.isDemo,
        // 顶部天气（失败时 weather=null，UI 自动隐藏）
        weather: null,
        // 城市选择底部弹层
        cityPickerOpen: false,
        hotCities: cityStore.HOT,
        locatedCity: '',
        locating: false,
        // 首次登录「实名与履约承诺」弹窗
        pledgeOpen: false,
    },

    onLoad() {
        this.restore();
        this.autoLocate();
    },

    onShow() {
        // 发布页返回的一次性标记：重置日期筛选为"全部"，保证刚发布的活动一定能看到。
        // 标记读完即删，避免以后每次进首页都被重置。
        try {
            const resetFilter = wx.getStorageSync('moto_reset_date_filter');
            if (resetFilter) {
                wx.removeStorageSync('moto_reset_date_filter');
                this.setData({ dateFilter: resetFilter === 'all' ? 'all' : String(resetFilter) });
            }
        } catch (e) { /* 存储读取失败不影响主流程 */ }
        // 从城市选择页返回时同步当前城市
        const city = cityStore.getCurrentCity() || cityStore.NATIONWIDE;
        const cityChanged = city !== this.data.currentCity;
        if (cityChanged) {
            this.setData({ currentCity: city });
        }
        // 从发布页 tab 返回时刷新列表
        if (this.data.authState === 'signed-in') {
            this.loadRides();
        } else if (this.data.authState === 'signed-out') {
            this.restore();
        }
        // 天气随城市变化刷新；首次进入也拉一次
        if (cityChanged || !this._weatherCity) this.loadWeather();
    },

    // 加载顶部天气：以当前城市坐标查 open-meteo，失败静默隐藏（不影响主流程）。
    loadWeather() {
        const city = this.data.currentCity;
        this._weatherCity = city;
        weatherStore.load(city).then(weather => {
            if (this._weatherCity !== city) return; // 城市已切换，丢弃过期结果
            this.setData({ weather: weather || null });
        });
    },

    // 首次进入：若用户还没选过城市，自动定位并设为当前城市
    autoLocate() {
        if (cityStore.getCurrentCity()) return; // 尊重用户此前的选择（含"全国"）
        cityStore.locateCity().then(result => {
            if (result.error || !result.city) return;
            cityStore.setCurrentCity(result.city);
            this.locatedCity = result.city; // 记住定位城市：注册完成后默认展示它当天的活动
            this.setData({ currentCity: result.city });
            if (this.data.authState === 'signed-in') this.loadRides();
        });
    },

    onPullDownRefresh() {
        const self = this;
        this.loadRides(function () {
            wx.stopPullDownRefresh();
        });
    },

    async restore() {
        this.setData({ authState: 'checking', viewState: 'loading' });
        try {
            const result = await getApp().ensureSession();
            if (result && result.error) {
                throw result.error;
            }
            if (!result || !result.session) {
                getApp().resetSession();
                this.setData({ authState: 'signed-out', rides: [], viewState: 'ready' });
                return;
            }
            this.currentUser = result.session.user || {};
            this.setData({ authState: 'signed-in' });
            // 注册/登录完成后：默认展示当前城市「今天」的活动。
            // _freshSignIn 仅由登录组件触发（冷启动恢复不重置用户此前手动选的日期）。
            this.applyFreshSignInDefault();
            this.loadRides();
            this.maybeShowPledge();
        } catch (error) {
            getApp().resetSession();
            this.setData({ authState: 'signed-out', rides: [], viewState: 'ready' });
        }
    },

    onSignedIn() {
        // 标记本次是从登录组件完成注册/登录，restore 成功后套用「当前城市 + 今天」默认视图
        this._freshSignIn = true;
        getApp().resetSession();
        this.restore();
    },

    // 注册完成后把视图收敛到「当前城市 + 今天」：
    // 日期筛选设为今天（日期条第一格），城市若仍停在"全国"且有定位结果则切到定位城市。
    applyFreshSignInDefault() {
        if (!this._freshSignIn) return;
        this._freshSignIn = false;
        const todayKey = this.data.dateOptions && this.data.dateOptions[0]
            ? this.data.dateOptions[0].key : 'all';
        const patch = { dateFilter: todayKey };
        const city = this.data.currentCity;
        const isNationwide = !city || city === cityStore.NATIONWIDE;
        const located = this.locatedCity || cityStore.getCurrentCity();
        if (isNationwide && located && located !== cityStore.NATIONWIDE) {
            patch.currentCity = located;
            cityStore.setCurrentCity(located);
            this._weatherCity = ''; // 触发天气按新城市刷新
        }
        this.setData(patch);
        this.loadWeather();
    },

    async loadRides(done) {
        // 已有列表时静默刷新：从详情页/发布页返回不该先闪一屏 loading。
        if (!this.data.allRides || this.data.allRides.length === 0) {
            this.setData({ viewState: 'loading', errorMessage: '' });
        }
        // 活动列表与全部用户资料并行拉：
        // 原来这里是「查活动 → 再整表拉报名名单 → 再按 id 拉用户资料」三段串行，
        // 而且报名名单被重复拉了两遍。现在名单与活动在 store.list 内部并行，
        // 用户资料与列表也同时发起（资料是全表轻量查询，不依赖成员 id），共 1 轮往返。
        let result;
        try {
            const parts = await Promise.all([
                store.list({ light: true }),
                profileStore.loadAll().catch(() => { /* 头像资料失败不影响列表 */ }),
            ]);
            result = parts[0];
        } catch (error) {
            result = { data: null, error: error || { message: '加载失败，请稍后重试' } };
        }
        if (typeof done === 'function') done();
        if (result.error) {
            // 静默刷新失败：保留用户正在看的列表，不切成错误页。
            if (this.data.allRides && this.data.allRides.length) return;
            this.setData({
                viewState: 'error',
                errorMessage: result.error.message || '加载失败，请稍后重试',
            });
            return;
        }
        const rides = Array.isArray(result.data) ? result.data : [];
        const allRides = this.decorateRides(rides);
        this.setData({ allRides });
        this.applyCityFilter(allRides, this.data.currentCity);
        // 预生成当前活动的分享封面海报（离屏 canvas），好友分享卡片显示活动而非首页。
        try { sharePoster.prime(allRides, this, 'sharePoster'); } catch (e) { /* 海报失败不影响列表 */ }

        // 超时活动即时结束补强：发起人进入/刷新首页时检测自己发起的超时活动，
        // 立即结算结束，不必等每小时定时任务。结算由 store.autoEndIfOverdue 保证幂等。
        this.maybeAutoEndMine(allRides, this.currentUser);
    },

    // 首页超时检测：只处理"我发起 + 未延迟 + 集合时间超过1小时 + 仍进行中"的活动。
    // 实例锁防止 loadRides 递归；结束后刷新列表，活动自然从发现页移除。
    async maybeAutoEndMine(rides, user) {
        if (this._autoEndingMine) return;
        const uid = user && user.id ? String(user.id) : '';
        if (!uid) return;
        const now = Date.now();
        const overdue = (rides || []).filter(function (r) {
            if (!r || !r.id || r.status === 'ended') return false;
            if (!r.ownerId || String(r.ownerId) !== uid) return false;
            if ((Number(r.delayCount) || 0) > 0) return false;
            const departAt = r.departAt || '';
            if (!departAt) return false;
            const start = new Date(departAt.replace(/-/g, '/')).getTime();
            return isFinite(start) && now - start > 60 * 60 * 1000;
        });
        if (!overdue.length) return;
        this._autoEndingMine = true;
        try {
            const session = { user: user };
            for (let i = 0; i < overdue.length; i++) {
                await store.autoEndIfOverdue(overdue[i], session);
            }
            await this.loadRides(); // 结束后刷新列表；递归调用被实例锁挡住
        } catch (e) {
            // 静默失败：定时任务兜底
        } finally {
            this._autoEndingMine = false;
        }
    },

    // 给活动补上发布人展示字段：旧活动缺名称/头像时，用当前会话资料兜底。
    // 同时一次性排好序：今天优先 > 未来由近及远 > 已过期 > 无日期；
    // 同组按集合时间由早到晚、再按发布时间由新到旧。allRides 排好后，
    // 城市/日期筛选只是过滤，顺序自然保留（进入首页即看到今天的活动）。
    decorateRides(rides) {
        const me = this.currentUser || {};
        // dateDiff 由 decorateDate 算出：今天=0、未来>0、过期<0、无有效日期=9999。
        const groupOf = function (diff) {
            if (diff === 0) return 0;
            if (diff > 0 && diff < 9999) return 1;
            if (diff < 0) return 2;
            return 3;
        };
        return (rides || []).map(function (r) {
            const isMine = !!(r.ownerId && me.id && r.ownerId === String(me.id));
            let ownerName = r.ownerName;
            let ownerAvatar = r.ownerAvatar;
            if (isMine) {
                if (!ownerName || ownerName === '匿名摩友') ownerName = me.name || ownerName;
                // 本地会话里的头像可能是本次会话的临时路径，重启即失效，不能拿来当展示地址
                if (!ownerAvatar && avatarUtil.isPersistentImage(me.avatarUrl)) ownerAvatar = me.avatarUrl;
            }
            const displayName = ownerName || '匿名摩友';
            const d = decorateDate(r.rideDate);
            const avatars = memberAvatarsOf(r);
            return Object.assign({}, r, {
                ownerName: displayName,
                ownerAvatar: ownerAvatar || '',
                ownerInitial: displayName.slice(0, 1),
                memberAvatars: avatars.memberAvatars,
                memberExtra: avatars.memberExtra,
                memberTotal: avatars.memberTotal,
                dateDay: d.dateDay,
                dateMonth: d.dateMonth,
                dateWeek: d.dateWeek,
                dateLabel: d.dateLabel,
                dateDiff: d.dateDiff,
                dateWeekend: d.dateWeekend,
                // 卡片上的日期文字：默认看「全部」时必须能一眼看出是哪天，
                // 7 天内用相对说法（今天/明天/3 天后），更远的用「11-29」。
                dateText: d.dateLabel || (d.dateMonth ? d.dateMonth + '-' + d.dateDay : ''),
            });
        }).sort(function (a, b) {
            const ga = groupOf(a.dateDiff);
            const gb = groupOf(b.dateDiff);
            if (ga !== gb) return ga - gb;
            if (ga === 1 && a.dateDiff !== b.dateDiff) return a.dateDiff - b.dateDiff;
            if (ga === 2 && a.dateDiff !== b.dateDiff) return b.dateDiff - a.dateDiff;
            const ta = String(a.meetTime || '');
            const tb = String(b.meetTime || '');
            if (ta !== tb) return ta < tb ? -1 : 1;
            const ca = String(a.createdAt || '');
            const cb = String(b.createdAt || '');
            if (ca !== cb) return ca > cb ? -1 : 1;
            return 0;
        });
    },

    // 按当前城市 + 日期快捷项筛选；"全国"显示所有城市。
    applyCityFilter(allRides, city) {
        const nationwide = !city || city === cityStore.NATIONWIDE;
        let rides = nationwide
            ? allRides.slice()
            : allRides.filter(item => item.city === city);
        const f = this.data.dateFilter;
        if (f && f !== 'all') rides = rides.filter(item => item.rideDate === f);
        this.setData({
            rides,
            viewState: rides.length === 0 ? 'empty' : 'ready',
        });
    },

    // 日期条切换：按具体日期筛选（'all' = 全部）。
    setDateFilter(event) {
        const key = event.currentTarget.dataset.key;
        if (!key || key === this.data.dateFilter) return;
        this.setData({ dateFilter: key });
        this.applyCityFilter(this.data.allRides, this.data.currentCity);
    },

    resetDateFilter() {
        this.setData({ dateFilter: 'all' });
        this.applyCityFilter(this.data.allRides, this.data.currentCity);
    },

    // ===== 月历：选日期条之外的更远日期 =====
    openCalendar() {
        const t = todayParts();
        let sel = { y: t.y, m: t.m };
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(this.data.dateFilter || '');
        if (m) sel = { y: Number(m[1]), m: Number(m[2]) };
        if (monthIdx(sel.y, sel.m) < monthIdx(t.y, t.m)) sel = { y: t.y, m: t.m };
        this.renderCalendar(sel.y, sel.m);
    },

    renderCalendar(y, m) {
        const t = todayParts();
        const minIdx = monthIdx(t.y, t.m);
        const maxIdx = minIdx + 12;
        const curIdx = monthIdx(y, m);
        this.setData({
            calendarOpen: true,
            calYear: y,
            calMonth: m,
            calTitle: y + ' 年 ' + m + ' 月',
            calDays: buildMonthCells(y, m, this.data.dateFilter),
            calCanPrev: curIdx > minIdx,
            calCanNext: curIdx < maxIdx,
        });
    },

    calPrev() {
        if (!this.data.calCanPrev) return;
        let y = this.data.calYear;
        let m = this.data.calMonth - 1;
        if (m < 1) { m = 12; y -= 1; }
        this.renderCalendar(y, m);
    },

    calNext() {
        if (!this.data.calCanNext) return;
        let y = this.data.calYear;
        let m = this.data.calMonth + 1;
        if (m > 12) { m = 1; y += 1; }
        this.renderCalendar(y, m);
    },

    onCalDay(event) {
        const item = event.currentTarget.dataset;
        if (item.disabled === true || !item.date) return;
        this.setData({ dateFilter: item.date, calendarOpen: false });
        this.applyCityFilter(this.data.allRides, this.data.currentCity);
    },

    closeCalendar() {
        this.setData({ calendarOpen: false });
    },

    // 月历内「查看全部」：回到全部日期并关闭弹层。
    viewAllDates() {
        this.setData({ dateFilter: 'all', calendarOpen: false });
        this.applyCityFilter(this.data.allRides, this.data.currentCity);
    },

    // 打开底部城市选择弹层（简约网格，模仿主流出行小程序）
    changeCity() {
        this.setData({ cityPickerOpen: true });
        if (!this.data.locatedCity && !this.data.locating) this.locateCity();
    },

    closeCityPicker() {
        this.setData({ cityPickerOpen: false });
    },

    // 弹层内定位当前城市
    locateCity() {
        this.setData({ locating: true });
        cityStore.locateCity().then(result => {
            this.setData({ locating: false });
            if (result.error) {
                this.setData({ locatedCity: '' });
                return;
            }
            this.setData({ locatedCity: result.city || '' });
        });
    },

    // 选中弹层里的城市：写入存储、刷新列表与天气、关闭弹层
    pickCity(event) {
        const city = event.currentTarget.dataset.city;
        if (!city) return;
        cityStore.setCurrentCity(city);
        this.setData({ currentCity: city, cityPickerOpen: false });
        this.loadWeather();
        this.applyCityFilter(this.data.allRides, city);
    },

    // 弹层内"定位的城市"快捷项
    pickLocated() {
        if (!this.data.locatedCity) {
            this.locateCity();
            return;
        }
        this.pickCity({ currentTarget: { dataset: { city: this.data.locatedCity } } });
    },

    // 查看全部城市：跳转完整城市页（搜索/字母索引）
    goCityPage() {
        this.setData({ cityPickerOpen: false });
        wx.navigateTo({ url: '/pages/city/city' });
    },

    handleRetry() {
        this.loadRides();
    },

    goPublish() {
        wx.navigateTo({ url: '/pages/publish/publish' });
    },

    openDetail(event) {
        const id = event.currentTarget.dataset.id;
        // 把列表里已加载的这条活动交给详情页做首屏种子：
        // 详情页先用它渲染完整界面，再后台拉最新数据，点进来不再先看一屏 loading。
        const ride = (this.data.allRides || []).filter(r => String(r.id) === String(id))[0];
        if (ride) {
            const cache = getApp().globalData.rideCache || (getApp().globalData.rideCache = {});
            cache[String(id)] = ride;
        }
        wx.navigateTo({ url: '/pages/detail/detail?id=' + id });
    },

    // 点击参加者头像：查看对方溜车资料
    openMember(event) {
        const d = event.currentTarget.dataset;
        const id = encodeURIComponent(d.id || '');
        const name = encodeURIComponent(d.name || '摩友');
        wx.navigateTo({ url: '/pages/profile/profile?id=' + id + '&name=' + name });
    },

    // 首次登录：未确认过「实名与履约承诺」时弹出，确认后本地记住不再弹。
    maybeShowPledge() {
        let ack = false;
        try { ack = !!wx.getStorageSync(PLEDGE_KEY); } catch (e) { ack = false; }
        if (!ack) this.setData({ pledgeOpen: true });
    },

    confirmPledge() {
        try { wx.setStorageSync(PLEDGE_KEY, true); } catch (e) { /* 存储失败不影响本次体验 */ }
        this.setData({ pledgeOpen: false });
    },

    // 分享按钮占位：阻止冒泡到卡片进入详情（分享由 open-type=share 触发）。
    noop() {},

    // 分享标题用通用邀约文案，不拼接活动名；具体是哪场活动由封面海报展示。
    buildShareTitle() {
        return '找到同路的骑友，一起出发';
    },

    // 首页卡片「分享」：把活动转发给微信好友，好友点开直达该活动详情并可报名。
    onShareAppMessage(event) {
        const fromButton = event && event.from === 'button';
        const d = fromButton && event.currentTarget ? event.currentTarget.dataset : {};
        // 卡片按钮分享：优先用按钮 dataset 里的活动；右上角菜单分享：用当前筛选列表第一场活动。
        // 两种情况都指向活动详情，不再返回首页缩略图。
        let id = d.id;
        let title = d.title;
        if (!id) {
            const first = (this.data.rides || [])[0];
            if (first && first.id) {
                id = first.id;
                title = first.title;
            }
        }
        if (!id) {
            return { title: this.buildShareTitle(), path: '/pages/index/index' };
        }
        return {
            title: this.buildShareTitle(),
            path: '/pages/detail/detail?id=' + id + '&from=share',
            imageUrl: sharePoster.get(id) || undefined,
        };
    },

    // 分享到朋友圈：同样带上当前第一场活动，点开直达详情。
    onShareTimeline() {
        const first = (this.data.rides || [])[0];
        return {
            title: this.buildShareTitle(),
            query: first && first.id ? 'id=' + first.id + '&from=share' : 'from=share',
            imageUrl: first ? (sharePoster.get(first.id) || undefined) : undefined,
        };
    },
});
