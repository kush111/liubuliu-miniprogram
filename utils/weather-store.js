// 天气数据层：从云端 weather 表读取（该表由服务端每日任务写入真实天气）。
// 小程序不直接请求外部天气 API —— 代开发小程序无法在公众平台配置 request 合法域名，
// 且 open-meteo 等境外域名无 ICP 备案，真机无法直连。读云端表走 SDK 已授权域名，真机可用。
// 读取失败时返回 null，UI 自动降级隐藏天气，不影响主流程。
const { cloud, cloudReady } = require('./cloud');

const CACHE_KEY_PREFIX = 'liuche_weather_';
const CACHE_TTL = 30 * 60 * 1000; // 30 分钟本地缓存（减少数据库请求）

function readCache(city) {
    try {
        const cached = wx.getStorageSync(CACHE_KEY_PREFIX + city);
        if (cached && cached.ts && (Date.now() - cached.ts < CACHE_TTL)) return cached.data;
    } catch (e) { /* ignore */ }
    return null;
}

function writeCache(city, data) {
    try {
        wx.setStorageSync(CACHE_KEY_PREFIX + city, { ts: Date.now(), data: data });
    } catch (e) { /* ignore */ }
}

// 取当前天气，resolve { temp, icon, text, code } 或 null（失败/全国/无数据）。不 reject。
async function load(city) {
    const name = String(city || '').trim();
    if (!name || name === '全国') return null;
    const cached = readCache(name);
    if (cached) return cached;

    if (!cloudReady || !cloud || !cloud.database) return null;
    try {
        const result = await cloud.database.from('weather')
            .select('city,temp,code,icon,text,updated_at')
            .eq('city', name);
        if (!result || result.error) return null;
        const rows = result.data || [];
        const row = Array.isArray(rows) ? rows[0] : rows;
        if (!row || typeof row.temp !== 'number') return null;
        const data = {
            temp: row.temp,
            code: row.code,
            icon: row.icon || '🌤️',
            text: row.text || '多云',
        };
        writeCache(name, data);
        return data;
    } catch (e) {
        return null;
    }
}

// 兼容旧调用：坐标查找/天气码映射保留导出，供脚本或调试使用。
function coordsOfCity(city) {
    const cityStore = require('./city-store');
    const name = String(city || '').trim();
    if (!name || name === cityStore.NATIONWIDE) return null;
    const found = cityStore.ALL.filter(function (c) { return c.name === name; })[0];
    return found ? { lat: found.lat, lng: found.lng } : null;
}

const WMO = {
    0: { icon: '☀️', text: '晴' }, 1: { icon: '🌤️', text: '少云' }, 2: { icon: '⛅', text: '多云' }, 3: { icon: '☁️', text: '阴' },
    45: { icon: '🌫️', text: '雾' }, 48: { icon: '🌫️', text: '雾凇' },
    51: { icon: '🌦️', text: '毛毛雨' }, 53: { icon: '🌦️', text: '毛毛雨' }, 55: { icon: '🌦️', text: '毛毛雨' },
    61: { icon: '🌧️', text: '小雨' }, 63: { icon: '🌧️', text: '中雨' }, 65: { icon: '🌧️', text: '大雨' },
    71: { icon: '🌨️', text: '小雪' }, 73: { icon: '🌨️', text: '中雪' }, 75: { icon: '❄️', text: '大雪' },
    80: { icon: '🌦️', text: '阵雨' }, 81: { icon: '🌧️', text: '阵雨' }, 82: { icon: '⛈️', text: '强阵雨' },
    95: { icon: '⛈️', text: '雷阵雨' }, 96: { icon: '⛈️', text: '雷暴冰雹' }, 99: { icon: '⛈️', text: '强雷暴' },
};
function weatherOfCode(code) {
    return WMO[Number(code)] || { icon: '🌤️', text: '多云' };
}

module.exports = {
    load,
    coordsOfCity,
    weatherOfCode,
};
