const store = require('../../utils/ride-store');
const cityStore = require('../../utils/city-store');

const BIKE_TYPES = ['不限车型', '街车', '跑车', '巡航', '复古', 'ADV', '踏板'];

// 车型要求支持多选：生成带选中态的选项，WXML 直接读 item.selected，避免 WXML 里调数组方法。
function bikeOptions(selected) {
    return BIKE_TYPES.map(function (name) {
        return { name: name, selected: (selected || []).indexOf(name) >= 0 };
    });
}

// 地点占位文案黑名单：地图选点时若微信没返回 POI 名称，早期版本会把「所选位置」
// 这类兜底文案当成地点名写进活动表，卡片就会显示「所选位置」而不是真实目的地。
// 现在既不写入、也不允许提交这些字面量。
const PLACEHOLDER_LOCATIONS = ['所选位置', '地图选点', '当前位置', '选择位置', '未命名地点'];

function isPlaceholderLocation(value) {
    const raw = typeof value === 'string' ? value.trim() : '';
    return raw === '' || PLACEHOLDER_LOCATIONS.indexOf(raw) >= 0;
}

// 地图选点后，微信只在「点到有名称的 POI」时才返回 name；
// 点到地图空白点或该点没有 POI 数据时 name 是空串，address 可能只有「河南省郑州市」这种粗地址。
// 这时不能塞「所选位置」充数（会被存进活动表，卡片就显示不出目的地），
// 而是弹一个可输入弹窗让用户起名。用户取消则用地址兜底，地址也没有就转手动填写。
function askPlaceName(kind, addressLabel, done) {
    const fallback = addressLabel || '';
    const canEdit = typeof wx.canIUse === 'function' && wx.canIUse('showModal.editable');
    if (!canEdit) {
        done(fallback);
        return;
    }
    wx.showModal({
        title: '给' + kind + '起个名字',
        content: '地图没有返回这个点的名称，队友只会看到地址。起个好认的名字，方便大家找路。',
        editable: true,
        placeholderText: kind === '目的地' ? '例如：豆腐店 / 雪花洞景区大门' : '例如：航海广场 A 座',
        confirmText: '确定',
        cancelText: fallback ? '用地址代替' : '自己填写',
        confirmColor: '#ff4d3d',
        success(r) {
            const typed = r && r.confirm && typeof r.content === 'string' ? r.content.trim() : '';
            // 空名字、或用户手输的正好是占位词，都退回地址兜底
            done(isPlaceholderLocation(typed) ? fallback : typed);
        },
        fail() {
            done(fallback);
        },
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
// 例外：23 点之后，下一个整点会跨到次日 00:00，这时日期必须一起推到明天，
// 否则默认组合是「今天 00:00」——一个已经过去 23 小时的时间，发布后立刻被判超时结束。
function defaultRideDate() {
    const now = new Date();
    const t = todayInfo();
    if (now.getHours() >= 23) {
        const tomorrow = new Date(t.y, t.m - 1, t.d + 1);
        return dateStr(tomorrow.getFullYear(), tomorrow.getMonth() + 1, tomorrow.getDate());
    }
    return dateStr(t.y, t.m, t.d);
}

// 默认集合时间：当前下一小时整点。例如 12:19 -> 13:00，09:00 -> 10:00；23 点 -> 次日 00:00。
function defaultMeetTime() {
    const now = new Date();
    const nextHour = (now.getHours() + 1) % 24;
    return pad(nextHour) + ':00';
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

// 日期 + 集合时间 -> 时间戳。用 Date(y,m,d,h,mi) 构造而不是拼字符串：
// iOS 不认 "yyyy-mm-dd hh:mm" 里的短横线，构造函数两个平台结果一致。
// 解析失败返回 null，由调用方决定是否放行。
function parseDepartTime(date, time) {
    const d = parseDate(date);
    const t = /^(\d{1,2}):(\d{2})$/.exec(time || '');
    if (!d || !t) return null;
    const stamp = new Date(d.y, d.m - 1, d.d, Number(t[1]), Number(t[2]), 0, 0).getTime();
    return Number.isFinite(stamp) ? stamp : null;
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
            destinationPoint: '',
            destinationAddress: '',
            destinationLat: null,
            destinationLng: null,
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
        // 集合地点输入方式：map = 微信地图选点；manual = 手动填写
        locationMode: 'map',
        // 目的地输入方式：map = 微信地图选点；manual = 手动填写
        destinationMode: 'map',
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
        // 手动改动目的地名称时，清掉地图选点留下的地址与经纬度
        if (field === 'destinationPoint') {
            patch['form.destinationAddress'] = '';
            patch['form.destinationLat'] = null;
            patch['form.destinationLng'] = null;
        }
        this.setData(patch);
    },

    // ===== 目的地位置：微信原生地图选点 / 手动填写 =====
    chooseDestination() {
        const self = this;
        wx.chooseLocation({
            success(res) {
                // name 为空说明这个点没有 POI 名称（点空白点、或小地方没收录），
                // 交给 askPlaceName 让用户起名；绝不写「所选位置」这种占位文案进活动表。
                const poiName = (res.name || '').trim();
                const poiAddress = (res.address || '').trim();
                const apply = label => {
                    self.setData({
                        'form.destinationPoint': label,
                        'form.destinationAddress': poiAddress,
                        'form.destinationLat': res.latitude,
                        'form.destinationLng': res.longitude,
                        // 起不出名字就不硬留在地图卡片里，转手动填写让用户直接打
                        destinationMode: label ? 'map' : 'manual',
                        formError: '',
                    });
                };
                if (poiName !== '') {
                    apply(poiName);
                    return;
                }
                askPlaceName('目的地', poiAddress, apply);
            },
            fail(err) {
                const msg = err && err.errMsg ? err.errMsg : '';
                if (msg.indexOf('auth deny') >= 0 || msg.indexOf('authorize') >= 0) {
                    wx.showModal({
                        title: '需要位置权限',
                        content: '请在设置里允许获取位置，才能在地图上选择目的地；也可以切换到手动填写。',
                        confirmText: '去设置',
                        cancelText: '手动填写',
                        confirmColor: '#ff5a1f',
                        success(r) {
                            if (r.confirm) {
                                wx.openSetting();
                            } else {
                                self.setData({ destinationMode: 'manual' });
                            }
                        },
                    });
                } else if (msg.indexOf('cancel') < 0) {
                    wx.showToast({ title: '选点失败，可手动填写目的地', icon: 'none' });
                }
            },
        });
    },

    switchDestinationMode(event) {
        this.setData({ destinationMode: event.currentTarget.dataset.mode });
    },

    openPickedDestination() {
        const f = this.data.form;
        if (f.destinationLat === null || f.destinationLat === undefined || f.destinationLng === null || f.destinationLng === undefined) return;
        wx.openLocation({
            latitude: f.destinationLat,
            longitude: f.destinationLng,
            name: f.destinationPoint,
            address: f.destinationAddress,
            scale: 16,
        });
    },

    // ===== 集合地点：微信原生地图选点 =====
    chooseLocation() {
        const self = this;
        wx.chooseLocation({
            success(res) {
                // 选点后按经纬度自动落到最近城市，作为活动所属城市
                const match = cityStore.nearestCity(res.latitude, res.longitude);
                // 同目的地：name 为空时引导用户起名，不写占位文案
                const poiName = (res.name || '').trim();
                const poiAddress = (res.address || '').trim();
                const apply = label => {
                    self.setData({
                        'form.meetPoint': label,
                        'form.meetAddress': poiAddress,
                        'form.meetLat': res.latitude,
                        'form.meetLng': res.longitude,
                        'form.city': match ? match.city : self.data.form.city,
                        locationMode: label ? 'map' : 'manual',
                        formError: '',
                    });
                };
                if (poiName !== '') {
                    apply(poiName);
                    return;
                }
                askPlaceName('集合点', poiAddress, apply);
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
        if (!f.destinationPoint || f.destinationPoint.trim() === '') return '请填写目的地位置';
        if (isPlaceholderLocation(f.destinationPoint)) return '目的地请填写真实地点名称，不要用「所选位置」';
        if (!f.rideDate) return '请选择骑行日期';
        if (!f.meetTime) return '请选择集合时间';
        if (!f.meetPoint || f.meetPoint.trim() === '') return '请填写集合地点';
        if (isPlaceholderLocation(f.meetPoint)) return '集合地点请填写真实地点名称，不要用「所选位置」';
        if (!f.city || f.city === cityStore.NATIONWIDE) return '请选择活动城市';
        // 集合时间必须晚于当前时间：日期只限制到「今天及以后」，时间却能选任意时刻，
        // 「今天 + 08:00」这种组合发布出去就是一条已过期活动，会被超时逻辑立刻结束。
        const startAt = parseDepartTime(f.rideDate, f.meetTime);
        if (startAt !== null && startAt <= Date.now()) {
            return '集合时间已过，请改到更晚的时间或换一天';
        }
        const max = Number(f.maxRiders);
        if (!Number.isFinite(max) || max < 2) return '人数至少 2 人（含发起人）';
        if (max > 18) return '人数上限最多 18 人';
        return '';
    },

    async submit() {
        if (this.data.submitting) return;
        const error = this.validate();
        if (error) {
            // 错误提示条在表单顶部、按钮在底部，表单长时用户根本看不到：
            // 同时给 toast + 滚回顶部，避免「点了没反应」的错觉。
            this.setData({ formError: error });
            wx.showToast({ title: error, icon: 'none' });
            wx.pageScrollTo({ scrollTop: 0, duration: 200 });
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
            // 一次性标记：回首页后把日期筛选重置为"全部"，保证刚发布的活动（尤其非今天）
            // 不会被首页残留的日期筛选过滤掉、看起来像发布失败。标记读完即删。
            try { wx.setStorageSync('moto_reset_date_filter', 'all'); } catch (e) { /* 存储失败不影响发布 */ }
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
                destinationPoint: '',
                destinationAddress: '',
                destinationLat: null,
                destinationLng: null,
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
            destinationMode: 'map',
            calendarOpen: false,
            formError: '',
        });
    },
});
