// 全国城市数据 + 定位。
// 坐标使用 GCJ-02（火星坐标），与微信小程序 wx.getLocation(type:'gcj02') 一致。
// 说明：wx.getLocation 只返回经纬度，不返回城市名；城市名反查通常需要地图 WebService key。
// 这里采用「内置主要城市经纬度 + 最近邻匹配」得到当前城市，无需任何 key，演示即可用。
// 生产环境如需精确到区县，可把 locateCity() 内部替换为地图逆地理编码，上层调用不变。

const CURRENT_CITY_KEY = 'moto_current_city';

// name 城市名, letter 拼音首字母, lat/lng GCJ-02, province 所属省, hot 热门
const CITIES = [
    // 直辖市 / 热门
    { name: '北京', letter: 'B', lat: 39.9042, lng: 116.4074, province: '北京', hot: true },
    { name: '上海', letter: 'S', lat: 31.2304, lng: 121.4737, province: '上海', hot: true },
    { name: '广州', letter: 'G', lat: 23.1291, lng: 113.2644, province: '广东', hot: true },
    { name: '深圳', letter: 'S', lat: 22.5431, lng: 114.0579, province: '广东', hot: true },
    { name: '天津', letter: 'T', lat: 39.3434, lng: 117.3616, province: '天津', hot: true },
    { name: '重庆', letter: 'C', lat: 29.5630, lng: 106.5516, province: '重庆', hot: true },
    { name: '成都', letter: 'C', lat: 30.5728, lng: 104.0668, province: '四川', hot: true },
    { name: '杭州', letter: 'H', lat: 30.2741, lng: 120.1551, province: '浙江', hot: true },
    { name: '武汉', letter: 'W', lat: 30.5928, lng: 114.3055, province: '湖北', hot: true },
    { name: '西安', letter: 'X', lat: 34.3416, lng: 108.9398, province: '陕西', hot: true },
    { name: '南京', letter: 'N', lat: 32.0603, lng: 118.7969, province: '江苏', hot: true },
    { name: '苏州', letter: 'S', lat: 31.2989, lng: 120.5853, province: '江苏', hot: true },
    { name: '长沙', letter: 'C', lat: 28.2282, lng: 112.9388, province: '湖南', hot: true },
    { name: '郑州', letter: 'Z', lat: 34.7466, lng: 113.6254, province: '河南', hot: true },
    { name: '青岛', letter: 'Q', lat: 36.0671, lng: 120.3826, province: '山东', hot: true },
    { name: '厦门', letter: 'X', lat: 24.4798, lng: 118.0894, province: '福建', hot: true },
    { name: '昆明', letter: 'K', lat: 25.0389, lng: 102.7183, province: '云南', hot: true },
    { name: '三亚', letter: 'S', lat: 18.2528, lng: 109.5119, province: '海南', hot: true },
    { name: '大连', letter: 'D', lat: 38.9140, lng: 121.6147, province: '辽宁', hot: true },
    { name: '宁波', letter: 'N', lat: 29.8683, lng: 121.5440, province: '浙江', hot: true },

    // 华北
    { name: '石家庄', letter: 'S', lat: 38.0428, lng: 114.5149, province: '河北' },
    { name: '唐山', letter: 'T', lat: 39.6305, lng: 118.1802, province: '河北' },
    { name: '秦皇岛', letter: 'Q', lat: 39.9354, lng: 119.6004, province: '河北' },
    { name: '邯郸', letter: 'H', lat: 36.6257, lng: 114.5390, province: '河北' },
    { name: '太原', letter: 'T', lat: 37.8706, lng: 112.5489, province: '山西' },
    { name: '大同', letter: 'D', lat: 40.0768, lng: 113.3004, province: '山西' },
    { name: '呼和浩特', letter: 'H', lat: 40.8424, lng: 111.7492, province: '内蒙古' },
    { name: '包头', letter: 'B', lat: 40.6574, lng: 109.8404, province: '内蒙古' },
    { name: '鄂尔多斯', letter: 'E', lat: 39.6087, lng: 109.9938, province: '内蒙古' },

    // 东北
    { name: '沈阳', letter: 'S', lat: 41.8057, lng: 123.4315, province: '辽宁' },
    { name: '鞍山', letter: 'A', lat: 41.1084, lng: 122.9956, province: '辽宁' },
    { name: '长春', letter: 'C', lat: 43.8171, lng: 125.3235, province: '吉林' },
    { name: '吉林市', letter: 'J', lat: 43.8379, lng: 126.5504, province: '吉林' },
    { name: '哈尔滨', letter: 'H', lat: 45.8038, lng: 126.5349, province: '黑龙江' },
    { name: '齐齐哈尔', letter: 'Q', lat: 47.3543, lng: 123.9180, province: '黑龙江' },
    { name: '牡丹江', letter: 'M', lat: 44.5580, lng: 129.6351, province: '黑龙江' },

    // 华东
    { name: '无锡', letter: 'W', lat: 31.4912, lng: 120.3119, province: '江苏' },
    { name: '常州', letter: 'C', lat: 31.8108, lng: 119.9736, province: '江苏' },
    { name: '徐州', letter: 'X', lat: 34.2058, lng: 117.2845, province: '江苏' },
    { name: '南通', letter: 'N', lat: 32.0167, lng: 120.8645, province: '江苏' },
    { name: '扬州', letter: 'Y', lat: 32.3932, lng: 119.4218, province: '江苏' },
    { name: '盐城', letter: 'Y', lat: 33.3478, lng: 120.1634, province: '江苏' },
    { name: '温州', letter: 'W', lat: 27.9938, lng: 120.6994, province: '浙江' },
    { name: '嘉兴', letter: 'J', lat: 30.7461, lng: 120.7555, province: '浙江' },
    { name: '金华', letter: 'J', lat: 29.0791, lng: 119.6474, province: '浙江' },
    { name: '绍兴', letter: 'S', lat: 30.0028, lng: 120.5823, province: '浙江' },
    { name: '台州', letter: 'T', lat: 28.6614, lng: 121.4208, province: '浙江' },
    { name: '合肥', letter: 'H', lat: 31.8206, lng: 117.2272, province: '安徽' },
    { name: '芜湖', letter: 'W', lat: 31.3526, lng: 118.3834, province: '安徽' },
    { name: '黄山', letter: 'H', lat: 29.7167, lng: 118.3377, province: '安徽' },
    { name: '福州', letter: 'F', lat: 26.0745, lng: 119.2965, province: '福建' },
    { name: '泉州', letter: 'Q', lat: 24.8741, lng: 118.6757, province: '福建' },
    { name: '莆田', letter: 'P', lat: 25.4310, lng: 119.0070, province: '福建' },
    { name: '南昌', letter: 'N', lat: 28.6829, lng: 115.8582, province: '江西' },
    { name: '九江', letter: 'J', lat: 29.7127, lng: 116.0019, province: '江西' },
    { name: '赣州', letter: 'G', lat: 25.8315, lng: 114.9350, province: '江西' },
    { name: '济南', letter: 'J', lat: 36.6512, lng: 117.1201, province: '山东' },
    { name: '烟台', letter: 'Y', lat: 37.4638, lng: 121.4479, province: '山东' },
    { name: '潍坊', letter: 'W', lat: 36.7068, lng: 119.1611, province: '山东' },
    { name: '临沂', letter: 'L', lat: 35.1043, lng: 118.3565, province: '山东' },
    { name: '威海', letter: 'W', lat: 37.5133, lng: 122.1207, province: '山东' },

    // 华中 / 华南
    { name: '宜昌', letter: 'Y', lat: 30.6915, lng: 111.2865, province: '湖北' },
    { name: '襄阳', letter: 'X', lat: 32.0087, lng: 112.1225, province: '湖北' },
    { name: '株洲', letter: 'Z', lat: 27.8272, lng: 113.1337, province: '湖南' },
    { name: '衡阳', letter: 'H', lat: 26.8923, lng: 112.5767, province: '湖南' },
    { name: '张家界', letter: 'Z', lat: 29.1171, lng: 110.4793, province: '湖南' },
    { name: '东莞', letter: 'D', lat: 23.0207, lng: 113.7518, province: '广东' },
    { name: '佛山', letter: 'F', lat: 23.0218, lng: 113.1214, province: '广东' },
    { name: '珠海', letter: 'Z', lat: 22.2710, lng: 113.5767, province: '广东' },
    { name: '中山', letter: 'Z', lat: 22.5201, lng: 113.3840, province: '广东' },
    { name: '惠州', letter: 'H', lat: 23.1116, lng: 114.4162, province: '广东' },
    { name: '汕头', letter: 'S', lat: 23.3545, lng: 116.6815, province: '广东' },
    { name: '湛江', letter: 'Z', lat: 21.2706, lng: 110.3586, province: '广东' },
    { name: '南宁', letter: 'N', lat: 22.8170, lng: 108.3669, province: '广西' },
    { name: '桂林', letter: 'G', lat: 25.2736, lng: 110.2900, province: '广西' },
    { name: '北海', letter: 'B', lat: 21.4824, lng: 109.1222, province: '广西' },
    { name: '海口', letter: 'H', lat: 20.0442, lng: 110.1999, province: '海南' },
    { name: '三亚', letter: 'S', lat: 18.2528, lng: 109.5119, province: '海南', hot: true },

    // 西南
    { name: '绵阳', letter: 'M', lat: 31.4673, lng: 104.6807, province: '四川' },
    { name: '乐山', letter: 'L', lat: 29.5521, lng: 103.7656, province: '四川' },
    { name: '宜宾', letter: 'Y', lat: 28.7697, lng: 104.6226, province: '四川' },
    { name: '遵义', letter: 'Z', lat: 27.7255, lng: 106.9274, province: '贵州' },
    { name: '贵阳', letter: 'G', lat: 26.6470, lng: 106.6302, province: '贵州' },
    { name: '大理', letter: 'D', lat: 25.6065, lng: 100.2676, province: '云南' },
    { name: '丽江', letter: 'L', lat: 26.8721, lng: 100.2327, province: '云南' },
    { name: '拉萨', letter: 'L', lat: 29.6520, lng: 91.1721, province: '西藏' },
    { name: '日喀则', letter: 'R', lat: 29.2673, lng: 88.8815, province: '西藏' },

    // 西北
    { name: '兰州', letter: 'L', lat: 36.0611, lng: 103.8343, province: '甘肃' },
    { name: '天水', letter: 'T', lat: 34.5809, lng: 105.7249, province: '甘肃' },
    { name: '西宁', letter: 'X', lat: 36.6171, lng: 101.7782, province: '青海' },
    { name: '银川', letter: 'Y', lat: 38.4872, lng: 106.2309, province: '宁夏' },
    { name: '乌鲁木齐', letter: 'W', lat: 43.8256, lng: 87.6168, province: '新疆' },
    { name: '喀什', letter: 'K', lat: 39.4704, lng: 75.9898, province: '新疆' },
    { name: '延安', letter: 'Y', lat: 36.5979, lng: 109.4807, province: '陕西' },
    { name: '宝鸡', letter: 'B', lat: 34.3616, lng: 107.2374, province: '陕西' },
];

// 去重（同名城市，如三亚）
const seen = {};
const UNIQUE = CITIES.filter(function (c) {
    if (seen[c.name]) return false;
    seen[c.name] = true;
    return true;
});

const HOT = UNIQUE.filter(function (c) { return c.hot; });

// 按拼音首字母分组，字母有序
function buildGroups() {
    const map = {};
    UNIQUE.forEach(function (c) {
        if (!map[c.letter]) map[c.letter] = [];
        map[c.letter].push(c);
    });
    return Object.keys(map).sort().map(function (letter) {
        return { letter: letter, cities: map[letter] };
    });
}
const GROUPS = buildGroups();
const LETTERS = GROUPS.map(function (g) { return g.letter; });

// 球面距离（公里），用于最近邻匹配
function distanceKm(lat1, lng1, lat2, lng2) {
    const rad = Math.PI / 180;
    const dLat = (lat2 - lat1) * rad;
    const dLng = (lng2 - lng1) * rad;
    const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(lat1 * rad) * Math.cos(lat2 * rad) *
        Math.sin(dLng / 2) * Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return 6371 * c;
}

// 经纬度 -> 最近的城市
function nearestCity(lat, lng) {
    let best = null;
    let bestDist = Infinity;
    UNIQUE.forEach(function (c) {
        const d = distanceKm(lat, lng, c.lat, c.lng);
        if (d < bestDist) {
            bestDist = d;
            best = c;
        }
    });
    return best ? { city: best.name, province: best.province, distanceKm: bestDist } : null;
}

// 调用微信定位并用最近邻匹配得到城市名。
// 返回 Promise，resolve { city, province, lat, lng, error } —— 不 reject。
function locateCity() {
    return new Promise(function (resolve) {
        wx.getLocation({
            type: 'gcj02',
            success: function (res) {
                const match = nearestCity(res.latitude, res.longitude);
                resolve({
                    city: match ? match.city : '',
                    province: match ? match.province : '',
                    lat: res.latitude,
                    lng: res.longitude,
                    error: null,
                });
            },
            fail: function (err) {
                const msg = err && err.errMsg ? err.errMsg : '';
                resolve({
                    city: '',
                    province: '',
                    lat: null,
                    lng: null,
                    error: {
                        denied: msg.indexOf('auth deny') >= 0 || msg.indexOf('authorize') >= 0,
                        message: msg,
                    },
                });
            },
        });
    });
}

function getCurrentCity() {
    try {
        return wx.getStorageSync(CURRENT_CITY_KEY) || '';
    } catch (e) {
        return '';
    }
}

function setCurrentCity(name) {
    try {
        if (name) wx.setStorageSync(CURRENT_CITY_KEY, name);
        else wx.removeStorageSync(CURRENT_CITY_KEY);
    } catch (e) {
        // ignore
    }
}

// 搜索：城市名包含关键字，或拼音首字母匹配
function search(keyword) {
    const kw = String(keyword || '').trim().toLowerCase();
    if (!kw) return [];
    return UNIQUE.filter(function (c) {
        return c.name.indexOf(kw) >= 0 || c.letter.toLowerCase() === kw;
    });
}

module.exports = {
    ALL: UNIQUE,
    HOT: HOT,
    GROUPS: GROUPS,
    LETTERS: LETTERS,
    NATIONWIDE: '全国',
    nearestCity,
    locateCity,
    getCurrentCity,
    setCurrentCity,
    search,
};
