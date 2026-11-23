// 骑行路线即时规划：用腾讯位置服务 WebService 把途经点连成贴着道路的曲线。
//
// 背景：微信小程序 map 组件的 polyline 只按给定点连直线，不会自己贴路；要画真实道路，
// 必须先拿到沿路的密集坐标点串。服务端有一个每小时算路任务（OSRM）兜底，但发布那一刻
// 还没算出来，所以这里用腾讯 direction API 在前端即时算，选完点立刻能看到曲线。
//
// 关键约束：
//   1) 腾讯骑行 bicycling 接口只支持单个 from/to（不像 driving 支持 waypoints），
//      所以多途经点必须两两分段算路，再把各段坐标串拼起来。
//   2) 返回的 polyline 是前向差分压缩数组：前两个是绝对坐标(×1e6)，之后两两是差值(×1e6)。
//      不能当成 [lat,lng,lat,lng] 直接读，否则坐标全错。
//   3) 坐标系：wx.chooseLocation 与腾讯地图都是 GCJ-02，直通，无需转换（与服务端 OSRM 不同）。
//   4) 任何失败（未配 key / 域名未配 / 网络异常 / 单次算路失败）都降级为关键点直线，
//      绝不阻塞发布或改路线，也不清空已有数据。
//
// 依赖配置见 ./map-config.js（key + request 合法域名 apis.map.qq.com）。

const mapConfig = require('./map-config');

const MAX_POINTS = 180; // 单场路线最多保留的沿路点数，与服务端算路脚本口径一致
const SEG_TIMEOUT = 8000; // 单段请求超时（毫秒）

// 前向差分解压腾讯 polyline → [{lat,lng}]。
// 规则：polyline[0]/1e6=起始纬度，polyline[1]/1e6=起始经度；
//       从下标 2 起两两为相对上一点的差值(÷1e6)累加。
function decodePolyline(coors) {
    if (!Array.isArray(coors) || coors.length < 2) return [];
    const nums = coors.map(function (v) { return Number(v); });
    if (nums.some(function (n) { return !Number.isFinite(n); })) return [];
    const lat0 = nums[0] / 1e6;
    const lng0 = nums[1] / 1e6;
    const points = [{ lat: lat0, lng: lng0 }];
    let lat = lat0;
    let lng = lng0;
    for (let i = 2; i + 1 < nums.length; i += 2) {
        lat += nums[i] / 1e6;
        lng += nums[i + 1] / 1e6;
        points.push({ lat: lat, lng: lng });
    }
    return points;
}

// 单段算路：from → to，返回沿路点串；失败返回 null（调用方对该段降级直线）。
function planSegment(from, to) {
    return new Promise(function (resolve) {
        const key = mapConfig.ROUTE_KEY;
        if (typeof wx === 'undefined' || !wx.request || !key) {
            resolve(null);
            return;
        }
        wx.request({
            url: mapConfig.DIRECTION_URL,
            method: 'GET',
            data: {
                from: from.lat + ',' + from.lng,
                to: to.lat + ',' + to.lng,
                key: key,
                output: 'json',
            },
            timeout: SEG_TIMEOUT,
            success: function (res) {
                try {
                    const body = res && res.data;
                    if (!body || body.status !== 0) { resolve(null); return; }
                    const routes = body.result && body.result.routes;
                    if (!Array.isArray(routes) || !routes.length) { resolve(null); return; }
                    const pts = decodePolyline(routes[0].polyline);
                    resolve(pts.length >= 2 ? pts : null);
                } catch (e) {
                    resolve(null);
                }
            },
            fail: function () { resolve(null); },
        });
    });
}

// 等间隔抽稀到最多 max 点，保证首尾点保留。
function thin(points, max) {
    const limit = Math.max(2, Number(max) || MAX_POINTS);
    const arr = Array.isArray(points) ? points : [];
    if (arr.length <= limit) return arr;
    const out = [];
    const last = arr.length - 1;
    for (let i = 0; i < limit; i++) {
        out.push(arr[Math.round(i * last / (limit - 1))]);
    }
    return out;
}

// 拼接各段点串：相邻段会共用连接点，去重后合并成一条连续折线。
// 注意：这里只接受已算好的真实沿路点；失败段不再用关键点直线补齐——
// 直线绝不能混进返回串，否则一旦被调用方写进 route_path，详情页会优先显示这条
// 假"真实路线"，盖住后台 OSRM 算出的贴路曲线（真机显示直线的根因）。
function joinSegments(segmentLists) {
    const merged = [];
    segmentLists.forEach(function (pts, idx) {
        const list = Array.isArray(pts) && pts.length >= 2 ? pts : [];
        list.forEach(function (p, i) {
            // 后续段跳过首点（与上一段末点重复）
            if (idx > 0 && i === 0 && merged.length) return;
            merged.push(p);
        });
    });
    return merged;
}

// 对外主入口：给定关键点数组 [{lat,lng}]，返回沿真实道路的坐标串 [{lat,lng}]。
// 重要口径：只有「每一段都算路成功」才返回真实点串；任一段失败一律返回空数组。
// 原因：调用方（发布/改路线）会把非空结果写进 route_path，而详情页优先用 route_path
// 画线。若失败时用关键点直线兜底并写入，就会用直线覆盖后台真实路线，且一直显示直线。
// 返回空时 route_path 保持原样/留空，关键点直线只在渲染层临时示意，后台算路后自动变曲线。
async function planRoute(points) {
    const pts = Array.isArray(points)
        ? points.filter(function (p) { return p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)); })
        : [];
    if (pts.length < 2) return [];
    if (!mapConfig.isConfigured()) return []; // 未配 key：静默降级，不发请求

    const segments = [];
    for (let i = 0; i + 1 < pts.length; i++) {
        // 串行：腾讯体验 key 有频次限制，串行更稳；段数一般 ≤ 5。
        const seg = await planSegment(
            { lat: Number(pts[i].lat), lng: Number(pts[i].lng) },
            { lat: Number(pts[i + 1].lat), lng: Number(pts[i + 1].lng) }
        );
        if (!seg || seg.length < 2) return []; // 任一段失败：整条放弃，绝不用直线污染 route_path
        segments.push(seg);
    }
    const all = joinSegments(segments);
    return all.length >= 2 ? thin(all, MAX_POINTS) : [];
}

module.exports = {
    planRoute: planRoute,
    decodePolyline: decodePolyline, // 导出便于测试
    thin: thin,
    joinSegments: joinSegments,
    MAX_POINTS: MAX_POINTS,
};
