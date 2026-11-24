// 天气抓取脚本（服务端/本地运行，不在小程序内执行）
// 从 city-store 读取全部城市坐标，批量请求 open-meteo（免费无 key），
// 输出 weather.json（供核对）与 weather.sql（UPSERT 到云端 weather 表）。
// running: node scripts/fetch-weather.js
const fs = require('fs');
const path = require('path');
const https = require('https');

// 复用小程序城市数据（纯数据结构，require 不触发 wx）
const cityStore = require('../utils/city-store');

const WMO = {
    0: ['☀️', '晴'], 1: ['🌤️', '少云'], 2: ['⛅', '多云'], 3: ['☁️', '阴'],
    45: ['🌫️', '雾'], 48: ['🌫️', '雾凇'],
    51: ['🌦️', '毛毛雨'], 53: ['🌦️', '毛毛雨'], 55: ['🌦️', '毛毛雨'],
    56: ['🌧️', '冻雨'], 57: ['🌧️', '冻雨'],
    61: ['🌧️', '小雨'], 63: ['🌧️', '中雨'], 65: ['🌧️', '大雨'],
    66: ['🌧️', '冻雨'], 67: ['🌧️', '冻雨'],
    71: ['🌨️', '小雪'], 73: ['🌨️', '中雪'], 75: ['❄️', '大雪'], 77: ['❄️', '雪粒'],
    80: ['🌦️', '阵雨'], 81: ['🌧️', '阵雨'], 82: ['⛈️', '强阵雨'],
    85: ['🌨️', '阵雪'], 86: ['❄️', '强阵雪'],
    95: ['⛈️', '雷阵雨'], 96: ['⛈️', '雷暴冰雹'], 99: ['⛈️', '强雷暴'],
};
function weatherOfCode(code) {
    const w = WMO[Number(code)];
    return w ? { icon: w[0], text: w[1] } : { icon: '🌤️', text: '多云' };
}
function sqlLit(v) {
    if (v === null || v === undefined) return 'NULL';
    return "'" + String(v).replace(/'/g, "''") + "'";
}

function fetchBatch(cities) {
    const lats = cities.map(c => c.lat).join(',');
    const lngs = cities.map(c => c.lng).join(',');
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lats
        + '&longitude=' + lngs + '&current=temperature_2m,weather_code&timezone=Asia%2FShanghai';
    return new Promise(function (resolve, reject) {
        https.get(url, { timeout: 30000 }, function (res) {
            let buf = '';
            res.on('data', d => { buf += d; });
            res.on('end', function () {
                try { resolve(JSON.parse(buf)); }
                catch (e) { reject(new Error('JSON parse failed: ' + buf.slice(0, 200))); }
            });
        }).on('error', reject);
    });
}

async function main() {
    const cities = cityStore.ALL;
    const all = [];
    const BATCH = 50; // open-meteo 批量上限保守取 50
    for (let i = 0; i < cities.length; i += BATCH) {
        const group = cities.slice(i, i + BATCH);
        const result = await fetchBatch(group);
        const arr = Array.isArray(result) ? result : [result];
        group.forEach(function (c, idx) {
            const item = arr[idx];
            const cur = item && item.current;
            if (!cur || typeof cur.temperature_2m !== 'number') return;
            const w = weatherOfCode(cur.weather_code);
            all.push({
                city: c.name,
                temp: Math.round(cur.temperature_2m),
                code: cur.weather_code,
                icon: w.icon,
                text: w.text,
                observedAt: cur.time,
            });
        });
    }

    const outDir = path.join(__dirname);
    fs.writeFileSync(path.join(outDir, 'weather.json'), JSON.stringify(all, null, 2), 'utf8');

    // 单条批量 UPSERT（云数据库工具一次只能执行一条语句），同时输出 base64 便于工具传参。
    const vals = all.map(function (w) {
        return '(' + sqlLit(w.city) + ', ' + w.temp + ', ' + w.code + ', '
            + sqlLit(w.icon) + ', ' + sqlLit(w.text) + ', now())';
    }).join(',');
    const batchSql = 'INSERT INTO weather (city, temp, code, icon, text, updated_at) VALUES ' + vals
        + ' ON CONFLICT (city) DO UPDATE SET temp = EXCLUDED.temp, code = EXCLUDED.code, '
        + 'icon = EXCLUDED.icon, text = EXCLUDED.text, updated_at = now()';
    fs.writeFileSync(path.join(outDir, 'weather_batch.sql'), batchSql, 'utf8');
    fs.writeFileSync(path.join(outDir, 'weather_batch.b64'), Buffer.from(batchSql, 'utf8').toString('base64'), 'utf8');

    console.log('fetched ' + all.length + ' cities; wrote weather.json + weather_batch.sql + weather_batch.b64');
    console.log('sample:', JSON.stringify(all.slice(0, 3)));
}

main().catch(function (e) {
    console.error('fetch weather failed:', e && e.message);
    process.exit(1);
});
