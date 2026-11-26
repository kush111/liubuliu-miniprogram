const cityStore = require('../../utils/city-store');

Page({
    data: {
        hotCities: cityStore.HOT,
        groups: cityStore.GROUPS,
        letters: cityStore.LETTERS,
        keyword: '',
        searchResults: [],
        currentCity: cityStore.getCurrentCity(),
        locatedCity: '', // 定位到的城市
        locating: false,
        locateError: '',
        // 字母索引气泡 / 滚动目标
        alphaBubble: '',
        scrollTo: '',
    },

    onLoad() {
        // 位置授权改为手动触发：进入城市页不再主动调 wx.getLocation。
        // 用户想定位时点页面顶部「点击自动定位」行或「重新定位」按钮即可。
    },

    // 手动定位当前城市（用户点定位行/重新定位按钮时触发）
    locate() {
        this.setData({ locating: true, locateError: '' });
        cityStore.locateCity().then(result => {
            this.setData({ locating: false });
            if (result.error) {
                this.setData({
                    locateError: result.error.denied
                        ? '未授权定位，请在设置里允许，或手动选择城市'
                        : '定位失败，可手动选择城市',
                });
                return;
            }
            this.setData({ locatedCity: result.city || '' });
        });
    },

    // 点击定位行：用定位到的城市作为选择
    pickLocated() {
        if (!this.data.locatedCity) {
            this.locate();
            return;
        }
        this.choose(this.data.locatedCity);
    },

    onSearchInput(event) {
        const kw = event.detail.value;
        this.setData({
            keyword: kw,
            searchResults: cityStore.search(kw),
        });
    },

    clearSearch() {
        this.setData({ keyword: '', searchResults: [] });
    },

    onCityTap(event) {
        const city = event.currentTarget.dataset.city;
        this.choose(city);
    },

    // 选中城市：写入存储并返回上一页（发现页 onShow 会刷新）
    choose(city) {
        if (!city) return;
        cityStore.setCurrentCity(city);
        const pages = getCurrentPages();
        if (pages.length > 1) {
            wx.navigateBack();
        } else {
            wx.switchTab({ url: '/pages/index/index' });
        }
    },

    // 右侧字母索引：滚动到分组 + 显示气泡
    onAlphaTouch(event) {
        const letter = event.currentTarget.dataset.letter;
        if (!letter) return;
        this.setData({ alphaBubble: letter, scrollTo: 'group-' + letter });
    },

    onAlphaTouchMove(event) {
        // 手指沿字母栏滑动时，按位置命中对应字母
        if (!event.touches || !event.touches[0]) return;
        const y = event.touches[0].clientY;
        const query = wx.createSelectorQuery().in(this);
        query.selectAll('.alpha-item').boundingClientRect(rects => {
            if (!rects || !rects.length) return;
            let hit = null;
            for (let i = 0; i < rects.length; i++) {
                const r = rects[i];
                if (y >= r.top && y <= r.bottom) {
                    hit = this.data.letters[i];
                    break;
                }
            }
            if (hit && hit !== this.data.alphaBubble) {
                this.setData({ alphaBubble: hit, scrollTo: 'group-' + hit });
            }
        }).exec();
    },

    onAlphaTouchEnd() {
        const self = this;
        setTimeout(function () {
            self.setData({ alphaBubble: '' });
        }, 400);
    },
});
