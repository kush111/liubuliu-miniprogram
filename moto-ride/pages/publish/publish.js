const store = require('../../utils/ride-store');
const cityStore = require('../../utils/city-store');

const BIKE_TYPES = ['不限车型', '街车', '跑车', '巡航', '复古', 'ADV', '踏板'];

// 车型要求支持多选：生成带选中态的选项，WXML 直接读 item.selected，避免 WXML 里调数组方法。
function bikeOptions(selected) {
    return BIKE_TYPES.map(function (name) {
        return { name: name, selected: (selected || []).indexOf(name) >= 0 };
    });
}

// 人数上限：2~18 人可选（含发起人自己至少 2 人才有意义），默认 8。
const MAX_RIDERS_OPTIONS = [2, 3, 4, 5, 6, 8, 10, 12, 15, 18];
const WEEK_LABELS = ['一', '二', '三', '四', '五', '六', '日'];
const MONTH_LIMIT = 12; // 可选择范围：今天起 12 个月内

function pad(n) {
    return String(n).padStart(2, '0');
}

function dateStr(y, m, d) {
    return y + '-' + pad(m) + '-' + pad(d);
}

function todayInfo() {
    const now = new Date();
    return { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
}

// 默认骑行日期：今天（发布时多为当天或近期出行）。
function defaultRideDate() {
    const t = todayInfo();
    return dateStr(t.y, t.m, t.d);
}

// 默认集合时间：当前下一小时整点。例如 12:19 -> 13:00，09:00 -> 10:00；23 点 -> 次日 00:00。
function defaultMeetTime() {
    const now = new Date();
    const nextHour = (now.getHours() + 1) % 24;
    return pad(nextHour) + ':00';
}

// 把路线坐标点转成地图组件所需的 markers / polyline / 视野中心。
// 起点绿色、终点红色、途经橙色；polyline 按选点顺序连线。
function routeMapView(points) {
    const pts = Array.isArray(points) ? points : [];
    if (!pts.length) return { routeMarkers: [], routeLines: [], routeCenterLat: 39.9042, routeCenterLng: 116.4074, routeScale: 11 };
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
    const lines = pts.length > 1
        ? [{ points: pts.map(function (p) { return { latitude: p.lat, longitude: p.lng }; }), color: '#ff5a1f', width: 6, dottedLine: false }]
        : [];
    const mid = pts[Math.floor(pts.length / 2)];
    return {
        routeMarkers: markers,
        routeLines: lines,
        routeCenterLat: mid.lat,
        routeCenterLng: mid.lng,
        routeScale: pts.length > 1 ? 13 : 15,
    };
}

// 活动必须归属具体城市；"全国"不能作为活动城市，留空让用户选。
function formCityDefault() {
    const c = cityStore.getCurrentCity();
    return (!c || c === cityStore.NATIONWIDE) ? '' : c;
}

function parseDate(str) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(str || '');
    return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
}

// 月份序号，用于比较范围边界
function monthIndex(y, m) {
    return y * 12 + (m - 1);
}

// 生成某个月的日历格子（周一起始），过去日期禁选
function buildCalendar(y, m, selected) {
    const t = todayInfo();
    const todayStr = dateStr(t.y, t.m, t.d);
    const firstWeekday = (new Date(y, m - 1, 1).getDay() + 6) % 7; // 0=周一
    const daysInMonth = new Date(y, m, 0).getDate();
    const cells = [];

    for (let i = 0; i < firstWeekday; i++) {
        cells.push({ empty: true, key: 'e' + i });
    }
    for (let d = 1; d <= daysInMonth; d++) {
        const value = dateStr(y, m, d);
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

Page({
    data: {
        authState: 'checking',
        // 车型要求：多选选项（对象数组，含选中态） + 表单内已选数组
        bikeTypes: bikeOptions(['不限车型']),
        maxRiderOptions: MAX_RIDERS_OPTIONS,
        maxRiderIndex: MAX_RIDERS_OPTIONS.indexOf(8),
        today: (function () {
            const t = todayInfo();
            return dateStr(t.y, t.m, t.d);
        })(),
        form: {
            title: '',
            route: '',
            routePoints: [],
            rideDate: defaultRideDate(),
            meetTime: defaultMeetTime(),
            meetPoint: '',
            meetAddress: '',
            meetLat: null,
            meetLng: null,
            city: formCityDefault(),
            bikeTypes: ['不限车型'],
            maxRiders: '8',
            note: '',
        },
        // 地图规划路线：坐标点列表 + 地图组件视图
        routeMarkers: [],
        routeLines: [],
        routeCenterLat: 39.9042,
        routeCenterLng: 116.4074,
        routeScale: 11,
        // 集合地点输入方式：map = 微信地图选点；manual = 手动填写
        locationMode: 'map',
        // 自定义月历状态
        weekLabels: WEEK_LABELS,
        calendarOpen: false,
        calYear: 0,
        calMonth: 0,
        calTitle: '',
        calDays: [],
        canPrev: false,
        canNext: false,
        formError: '',
        submitting: false,
    },

    onLoad() {
        this.restore();
    },

    onShow() {
        // 从城市选择页返回：同步刚选中的城市到表单（地图选点推断的城市不受影响）
        if (this._pickingCity) {
            this._pickingCity = false;
            const picked = cityStore.getCurrentCity();
            if (picked) {
                this.setData({ 'form.city': picked, formError: '' });
            }
        }
        if (this.data.authState === 'signed-out') {
            this.restore();
        }
    },

    // 打开城市选择页，选完返回后由 onShow 同步到表单
    openCity() {
        this._pickingCity = true;
        wx.navigateTo({ url: '/pages/city/city' });
    },

    async restore() {
        this.setData({ authState: 'checking' });
        try {
            const result = await getApp().ensureSession();
            if (result && result.error) throw result.error;
            if (!result || !result.session) {
                getApp().resetSession();
                this.setData({ authState: 'signed-out' });
                return;
            }
            this.setData({ authState: 'signed-in' });
        } catch (error) {
            getApp().resetSession();
            this.setData({ authState: 'signed-out' });
        }
    },

    onSignedIn() {
        getApp().resetSession();
        this.restore();
    },

    onFieldInput(event) {
        const field = event.currentTarget.dataset.field;
        const key = 'form.' + field;
        const patch = { [key]: event.detail.value, formError: '' };
        // 手动改动地点名称时，清掉地图选点留下的经纬度，避免名称与坐标不一致
        if (field === 'meetPoint') {
            patch['form.meetAddress'] = '';
            patch['form.meetLat'] = null;
            patch['form.meetLng'] = null;
        }
        this.setData(patch);
    },

    // ===== 骑行路线规划：在微信地图上依次选点，连成路线 =====
    syncRouteMap() {
        const v = routeMapView(this.data.form.routePoints);
        this.setData({
            routeMarkers: v.routeMarkers,
            routeLines: v.routeLines,
            routeCenterLat: v.routeCenterLat,
            routeCenterLng: v.routeCenterLng,
            routeScale: v.routeScale,
        });
    },

    // 在地图上新增一个途经点（用微信原生选点，和发送位置一致）。
    addRoutePoint() {
        const self = this;
        wx.chooseLocation({
            success(res) {
                const points = (self.data.form.routePoints || []).slice();
                points.push({ lat: res.latitude, lng: res.longitude, name: res.name || '途经点' });
                self.setData({ 'form.routePoints': points }, () => self.syncRouteMap());
            },
            fail(err) {
                const msg = err && err.errMsg ? err.errMsg : '';
                if (msg.indexOf('auth deny') >= 0 || msg.indexOf('authorize') >= 0) {
                    wx.showModal({
                        title: '需要位置权限',
                        content: '请在设置里允许获取位置，才能在地图上规划路线。',
                        confirmText: '去设置',
                        confirmColor: '#ff5a1f',
                        success(r) { if (r.confirm) wx.openSetting(); },
                    });
                } else if (msg.indexOf('cancel') < 0) {
                    wx.showToast({ title: '选点失败，请重试', icon: 'none' });
                }
            },
        });
    },

    // 删除某个途经点
    removeRoutePoint(event) {
        const index = Number(event.currentTarget.dataset.index);
        const points = (this.data.form.routePoints || []).slice();
        if (!Number.isFinite(index) || index < 0 || index >= points.length) return;
        points.splice(index, 1);
        this.setData({ 'form.routePoints': points }, () => this.syncRouteMap());
    },

    // 清空路线点
    clearRoutePoints() {
        this.setData({ 'form.routePoints': [] }, () => this.syncRouteMap());
    },

    // ===== 集合地点：微信原生地图选点 =====
    chooseLocation() {
        const self = this;
        wx.chooseLocation({
            success(res) {
                // 选点后按经纬度自动落到最近城市，作为活动所属城市
                const match = cityStore.nearestCity(res.latitude, res.longitude);
                self.setData({
                    'form.meetPoint': res.name || '所选位置',
                    'form.meetAddress': res.address || '',
                    'form.meetLat': res.latitude,
                    'form.meetLng': res.longitude,
                    'form.city': match ? match.city : self.data.form.city,
                    locationMode: 'map',
                    formError: '',
                });
            },
            fail(err) {
                const msg = err && err.errMsg ? err.errMsg : '';
                if (msg.indexOf('auth deny') >= 0 || msg.indexOf('authorize') >= 0) {
                    wx.showModal({
                        title: '需要位置权限',
                        content: '请在设置里允许获取位置，才能使用微信地图选点；也可以切换到手动填写。',
                        confirmText: '去设置',
                        cancelText: '手动填写',
                        confirmColor: '#ff5a1f',
                        success(r) {
                            if (r.confirm) {
                                wx.openSetting();
                            } else {
                                self.setData({ locationMode: 'manual' });
                            }
                        },
                    });
                } else if (msg.indexOf('cancel') < 0) {
                    wx.showToast({ title: '选点失败，可手动填写地点', icon: 'none' });
                }
            },
        });
    },

    switchLocationMode(event) {
        this.setData({ locationMode: event.currentTarget.dataset.mode });
    },

    openPickedLocation() {
        const f = this.data.form;
        if (f.meetLat === null || f.meetLng === null) return;
        wx.openLocation({
            latitude: f.meetLat,
            longitude: f.meetLng,
            name: f.meetPoint,
            address: f.meetAddress,
            scale: 16,
        });
    },

    // ===== 自定义月历（只选月日，不选年份） =====
    openCalendar() {
        const t = todayInfo();
        const sel = parseDate(this.data.form.rideDate) || { y: t.y, m: t.m };
        // 若当前选择早于本月，则定位到本月
        if (monthIndex(sel.y, sel.m) < monthIndex(t.y, t.m)) {
            sel.y = t.y;
            sel.m = t.m;
        }
        this.renderCalendar(sel.y, sel.m);
    },

    renderCalendar(y, m) {
        const t = todayInfo();
        const minIdx = monthIndex(t.y, t.m);
        const maxIdx = monthIndex(t.y, t.m) + MONTH_LIMIT;
        const curIdx = monthIndex(y, m);
        this.setData({
            calendarOpen: true,
            calYear: y,
            calMonth: m,
            calTitle: y + ' 年 ' + m + ' 月',
            calDays: buildCalendar(y, m, this.data.form.rideDate),
            canPrev: curIdx > minIdx,
            canNext: curIdx < maxIdx,
        });
    },

    calPrev() {
        if (!this.data.canPrev) return;
        let y = this.data.calYear;
        let m = this.data.calMonth - 1;
        if (m < 1) { m = 12; y -= 1; }
        this.renderCalendar(y, m);
    },

    calNext() {
        if (!this.data.canNext) return;
        let y = this.data.calYear;
        let m = this.data.calMonth + 1;
        if (m > 12) { m = 1; y += 1; }
        this.renderCalendar(y, m);
    },

    onCalDay(event) {
        const item = event.currentTarget.dataset;
        if (item.empty === true || item.disabled === true || !item.date) return;
        this.setData({
            'form.rideDate': item.date,
            formError: '',
            calendarOpen: false,
        });
    },

    closeCalendar() {
        this.setData({ calendarOpen: false });
    },

    noop() {},

    // 时间仍使用原生 picker
    onTimeChange(event) {
        this.setData({ 'form.meetTime': event.detail.value, formError: '' });
    },

    // 车型要求多选：点选可同时选中多个；"不限车型"与具体车型互斥，全不选用"不限车型"兜底。
    onBikePick(event) {
        const bike = event.currentTarget.dataset.bike;
        if (!bike) return;
        let picked = (this.data.form.bikeTypes || []).slice();
        if (bike === '不限车型') {
            picked = picked.indexOf('不限车型') >= 0 ? [] : ['不限车型'];
        } else {
            picked = picked.filter(function (b) { return b !== '不限车型'; });
            const at = picked.indexOf(bike);
            if (at >= 0) picked.splice(at, 1);
            else picked.push(bike);
            if (picked.length === 0) picked = ['不限车型'];
        }
        // 按 BIKE_TYPES 固定顺序展示，避免选后顺序乱跳
        picked = BIKE_TYPES.filter(function (b) { return picked.indexOf(b) >= 0; });
        this.setData({
            'form.bikeTypes': picked,
            bikeTypes: bikeOptions(picked),
        });
    },

    onMaxRidersChange(event) {
        const index = Number(event.detail.value) || 0;
        this.setData({
            maxRiderIndex: index,
            'form.maxRiders': String(MAX_RIDERS_OPTIONS[index]),
        });
    },

    validate() {
        const f = this.data.form;
        if (!f.title || f.title.trim() === '') return '请填写活动标题';
        if (!f.route || f.route.trim() === '') return '请填写骑行路线';
        if (!f.rideDate) return '请选择骑行日期';
        if (!f.meetTime) return '请选择集合时间';
        if (!f.meetPoint || f.meetPoint.trim() === '') return '请填写集合地点';
        if (!f.city || f.city === cityStore.NATIONWIDE) return '请选择活动城市';
        const max = Number(f.maxRiders);
        if (!Number.isFinite(max) || max < 2) return '人数至少 2 人（含发起人）';
        if (max > 18) return '人数上限最多 18 人';
        return '';
    },

    async submit() {
        if (this.data.submitting) return;
        const error = this.validate();
        if (error) {
            this.setData({ formError: error });
            return;
        }

        this.setData({ submitting: true, formError: '' });
        try {
            const session = await getApp().ensureSession();
            // 必须以真实微信身份发布：匿名会话会让服务端把 owner_id 写成 'anon'，
            // 导致发起人日后被当成外人、还要点报名。识别到失效登录态则拦截并引导重新登录。
            const loginUser = session && session.session && session.session.user;
            const loginId = loginUser ? String(loginUser.id || '') : '';
            if (!loginId || loginId === 'anon' || loginId === 'undefined' || loginId === 'null') {
                getApp().resetSession();
                this.setData({ submitting: false, authState: 'signed-out', formError: '登录状态已失效，请重新登录后再发布' });
                return;
            }
            const form = Object.assign({}, this.data.form, {
                maxRiders: Number(this.data.form.maxRiders),
                // 车型多选落库为顿号串，详情页/活动卡直接显示"街车、ADV"
                bikeType: (this.data.form.bikeTypes || []).join('、') || '不限车型',
            });
            delete form.bikeTypes;
            const result = await store.create(form, session && session.session);
            if (result.error) {
                this.setData({ formError: result.error.message || '发布失败，请重试', submitting: false });
                return;
            }
            // 让发现页定位到刚发布的活动城市，确保新活动一定能看到
            if (result.data && result.data.city) {
                cityStore.setCurrentCity(result.data.city);
            } else if (form.city) {
                cityStore.setCurrentCity(form.city);
            }
            wx.showToast({ title: '发布成功', icon: 'success' });
            this.resetForm();
            wx.switchTab({ url: '/pages/index/index' });
        } catch (e) {
            this.setData({ formError: '发布失败，请重试', submitting: false });
        }
    },

    resetForm() {
        this.setData({
            form: {
                title: '',
                route: '',
                routePoints: [],
                rideDate: defaultRideDate(),
                meetTime: defaultMeetTime(),
                meetPoint: '',
                meetAddress: '',
                meetLat: null,
                meetLng: null,
                city: formCityDefault(),
                bikeTypes: ['不限车型'],
                maxRiders: '8',
                note: '',
            },
            bikeTypes: bikeOptions(['不限车型']),
            maxRiderIndex: MAX_RIDERS_OPTIONS.indexOf(8),
            locationMode: 'map',
            calendarOpen: false,
            formError: '',
        });
    },
});
