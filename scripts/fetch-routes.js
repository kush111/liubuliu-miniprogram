// 骑行路线算路脚本（服务端/本地运行，不在小程序内执行）
//
// 背景：小程序端无法直接请求外部地图 API（第三方代开发、无法配置服务器域名），
// 所以真实路线在服务端算好写回云端，小程序只从 rides.route_path 读取并绘制。
// 算路引擎：OSRM 开源路由服务（公共 demo 实例，免 key），返回沿道路的密集坐标串。
//
// 用法：
//   1) 先用云数据库工具导出待算路活动，写成 input JSON 文件（结构见下方 INPUT 示例）。
//   2) node scripts/fetch-routes.js <input.json> <output.sql>
//   3) 用云数据库工具执行生成的 UPDATE SQL（写回 rides.route_path）。
//
// INPUT 示例（数组，每项一场活动）：
//   [
//     { "id": 10, "route_points": "[{\"lat\":..,\"lng\":..}, ...]" }
//   ]
// route_points 是 [{lat,lng,name}] 的 JSON 串（与 rides.route_points 同源）。
//
// 输出：一条批量 UPDATE SQL（CASE WHEN），把每场活动的沿路坐标串写进 route_path。
// route_path 为 [{lat,lng}] 的 JSON 串；算路失败的活动写空串（前端回退直线）。

const fs = require('fs');
const https = require('https');

// ===== 坐标系转换 =====
// 微信 chooseLocation / 腾讯地图底图用 GCJ-02（火星坐标），OSRM/OpenStreetMap 用 WGS-84。
// 中国大陆两者相差约 500 米：若不转换，算出的路线会 snap 到隔壁街道，画在微信地图上"弯但不贴路"。
// 流程：输入关键点 GCJ-02 -> WGS-84 算路 -> 路线点转回 GCJ-02 写库（微信地图展示）。
const PI = Math.PI;
const EARTH_A = 6378245.0;
const EE = 0.00669342162296594323;

function outOfChina(lat, lng) {
    return (lng < 72.004 || lng > 137.8347) || (lat < 0.8293 || lat > 55.8271);
}
function transformLat(x, y) {
    let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
    ret += (20.0 * Math.sin(y * PI) + 40.0 * Math.sin(y / 3.0 * PI)) * 2.0 / 3.0;
    ret += (160.0 * Math.sin(y / 12.0 * PI) + 320 * Math.sin(y * PI / 30.0)) * 2.0 / 3.0;
    return ret;
}
function transformLng(x, y) {
    let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    ret += (20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0 / 3.0;
    ret += (20.0 * Math.sin(x * PI) + 40.0 * Math.sin(x / 3.0 * PI)) * 2.0 / 3.0;
    ret += (150.0 * Math.sin(x / 12.0 * PI) + 300.0 * Math.sin(x / 30.0 * PI)) * 2.0 / 3.0;
    return ret;
}
function wgs84ToGcj02(lat, lng) {
    if (outOfChina(lat, lng)) return { lat: lat, lng: lng };
    let dLat = transformLat(lng - 105.0, lat - 35.0);
    let dLng = transformLng(lng - 105.0, lat - 35.0);
    const radLat = lat / 180.0 * PI;
    let magic = Math.sin(radLat);
    magic = 1 - EE * magic * magic;
    const sqrtMagic = Math.sqrt(magic);
    dLat = (dLat * 180.0) / ((EARTH_A * (1 - EE)) / (magic * sqrtMagic) * PI);
    dLng = (dLng * 180.0) / (EARTH_A / sqrtMagic * Math.cos(radLat) * PI);
    return { lat: lat + dLat, lng: lng + dLng };
}
// 迭代反解 GCJ-02 -> WGS-84，精度足够地图展示（误差 < 1e-7 度）
function gcj02ToWgs84(lat, lng) {
    if (outOfChina(lat, lng)) return { lat: lat, lng: lng };
    let wgsLat = lat, wgsLng = lng;
    for (let i = 0; i < 5; i++) {
        const g = wgs84ToGcj02(wgsLat, wgsLng);
        wgsLat += lat - g.lat;
        wgsLng += lng - g.lng;
    }
    return { lat: wgsLat, lng: wgsLng };
}

// OSRM 公共路由服务（demo 实例，免 key）。如需稳定量可换成自建 OSRM 或商业服务。
const OSRM_HOST = 'router.project-osrm.org';
const OSRM_PROFILE = 'driving'; // OSRM demo 仅提供 driving/foot/bike 中稳定可用的 driving；道路走向与骑行一致
const MAX_POINTS = 30; // 单场活动最多处理的途径点，防止 URL 过长

function httpGet(path) {
    return new Promise(function (resolve, reject) {
        https.get({ host: OSRM_HOST, path: path, timeout: 30000, headers: { 'User-Agent': 'liubuliu-route-fetch/1.0' } }, function (res) {
            let buf = '';
            res.on('data', d => { buf += d; });
            res.on('end', function () {
                try { resolve(JSON.parse(buf)); }
                catch (e) { reject(new Error('OSRM JSON parse failed: ' + buf.slice(0, 120))); }
            });
        }).on('error', reject).on('timeout', function () { reject(new Error('OSRM timeout')); });
    });
}

function parsePoints(raw) {
    if (!raw) return [];
    let arr = raw;
    if (typeof raw === 'string') {
        try { arr = JSON.parse(raw); } catch (e) { return []; }
    }
    if (!Array.isArray(arr)) return [];
    return arr
        .filter(p => p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)))
        .slice(0, MAX_POINTS)
        .map(p => ({ lat: Number(p.lat), lng: Number(p.lng) }));
}

// 对相邻两点调 OSRM，拼出整条沿道路路线。
// 每段返回 coords（已解压的 [lat,lng] 交错数组）。合并时去掉段间重复点。
async function routeBetween(a, b) {
    // OSRM 坐标顺序是 lng,lat
    const path = '/route/v1/' + OSRM_PROFILE + '/'
        + a.lng + ',' + a.lat + ';' + b.lng + ',' + b.lat
        + '?overview=full&geometries=geojson&steps=false';
    const res = await httpGet(path);
    if (!res || res.code !== 'Ok' || !Array.isArray(res.routes) || !res.routes.length) {
        throw new Error('OSRM no route: ' + (res && res.code));
    }
    // geojson: coordinates 是 [lng,lat] 数组
    const coords = res.routes[0].geometry && res.routes[0].geometry.coordinates;
    if (!Array.isArray(coords)) throw new Error('OSRM no geometry');
    return coords.map(c => ({ lat: Number(c[1]), lng: Number(c[0]) }));
}

async function buildRoute(points) {
    if (!points.length) return [];
    if (points.length === 1) return [{ lat: points[0].lat, lng: points[0].lng }];
    const merged = [];
    for (let i = 0; i < points.length - 1; i++) {
        let seg;
        try {
            seg = await routeBetween(points[i], points[i + 1]);
        } catch (e) {
            // 单段失败：用直线两点兜底，保证路线不断
            seg = [{ lat: points[i].lat, lng: points[i].lng }, { lat: points[i + 1].lat, lng: points[i + 1].lng }];
            console.error('  segment ' + i + ' failed, fallback straight: ' + e.message);
        }
        for (const p of seg) {
            const last = merged[merged.length - 1];
            if (last && Math.abs(last.lat - p.lat) < 1e-6 && Math.abs(last.lng - p.lng) < 1e-6) continue;
            merged.push({ lat: p.lat, lng: p.lng });
        }
        await new Promise(r => setTimeout(r, 120)); // 轻微节流，保护公共服务
    }
    return merged;
}

// 抽稀：地图展示无需上百个点，均匀采样到上限，保留首尾。
function thinPoints(arr, limit) {
    if (arr.length <= limit) return arr;
    const out = [];
    const step = (arr.length - 1) / (limit - 1);
    for (let i = 0; i < limit - 1; i++) out.push(arr[Math.round(i * step)]);
    out.push(arr[arr.length - 1]);
    return out;
}

function sqlLit(v) {
    if (v === null || v === undefined) return 'NULL';
    return "'" + String(v).replace(/'/g, "''") + "'";
}

async function main() {
    const inFile = process.argv[2];
    const outFile = process.argv[3];
    if (!inFile || !outFile) {
        console.error('usage: node fetch-routes.js <input.json> <output.sql>');
        process.exit(1);
    }
    const rides = JSON.parse(fs.readFileSync(inFile, 'utf8'));
    if (!Array.isArray(rides)) throw new Error('input JSON must be an array');

    const results = [];
    for (const ride of rides) {
        const id = Number(ride.id);
        if (!Number.isFinite(id)) continue;
        const points = parsePoints(ride.route_points);
        if (points.length < 2) {
            console.log('ride ' + id + ': no route points, skip');
            continue;
        }
        console.log('ride ' + id + ': routing ' + points.length + ' points...');
        // 关键点来自微信选点（GCJ-02），先反解到 WGS-84 再喂给 OSRM，否则 snap 到隔壁街道。
        const wgsPoints = points.map(function (p) { return gcj02ToWgs84(p.lat, p.lng); });
        const fullPath = await buildRoute(wgsPoints);
        // OSRM 返回 WGS-84，转回 GCJ-02 才能贴合微信地图底图。
        const gcjPath = fullPath.map(function (p) { return wgs84ToGcj02(p.lat, p.lng); });
        const pathArr = thinPoints(gcjPath, 180);
        const pathJson = pathArr.length >= 2 ? JSON.stringify(pathArr.map(p => ({ lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6) }))) : '';
        console.log('  -> ' + pathArr.length + ' path points');
        results.push({ id: id, path: pathJson });
    }

    if (!results.length) {
        fs.writeFileSync(outFile, '-- no rides with route points\n', 'utf8');
        const b64Empty = outFile.replace(/\.sql$/i, '') + '.b64';
        fs.writeFileSync(b64Empty, Buffer.from('SELECT 1 WHERE false', 'utf8').toString('base64'), 'utf8');
        console.log('no routes to update');
        return;
    }
    // 一条批量 UPDATE：CASE id WHEN ... THEN ... END
    let whens = results.map(r => 'WHEN ' + r.id + ' THEN ' + sqlLit(r.path)).join(' ');
    const ids = results.map(r => r.id).join(',');
    const sql = 'UPDATE rides SET route_path = CASE id ' + whens + ' END WHERE id IN (' + ids + ')';
    fs.writeFileSync(outFile, sql, 'utf8');
    // 同步生成 base64，便于云数据库工具的 sqlBase64 参数直接传参（避免长文本转义）。
    const b64File = outFile.replace(/\.sql$/i, '') + '.b64';
    fs.writeFileSync(b64File, Buffer.from(sql, 'utf8').toString('base64'), 'utf8');
    console.log('wrote ' + outFile + ' (' + results.length + ' rides) and ' + b64File);
}

main().catch(function (e) {
    console.error('fetch routes failed:', e && e.message);
    process.exit(1);
});
