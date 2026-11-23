// 验证详情页路线绘制：有 route_path 时画曲线，即使 route_points 为空（老数据兼容）。
// 直接复刻 detail.js 的 routeMapView 核心画线逻辑做断言（保持与源码同步）。
const fs = require('fs');

// 从源码按行号抽取 routeMapView 函数，确保测的是真实实现而非副本。
// 定位：起始行 = "function routeMapView("，结束行 = 其后第一个顶格的 "}"。
const lines = fs.readFileSync(require('path').join(__dirname, '..', 'pages', 'detail', 'detail.js'), 'utf8').split('\n');
let s = lines.findIndex(l => l.indexOf('function routeMapView(') >= 0);
if (s < 0) throw new Error('无法定位 routeMapView');
let e = -1;
for (let i = s + 1; i < lines.length; i++) {
    if (/^\}\s*$/.test(lines[i])) { e = i; break; }
}
if (e < 0) throw new Error('无法定位 routeMapView 结束');
const fnSrc = lines.slice(s, e + 1).join('\n');
const routeMapView = eval('(' + fnSrc + ')');

function check(name, got, want) {
    const g = JSON.stringify(got), w = JSON.stringify(want);
    if (g !== w) throw new Error('FAIL ' + name + ': got ' + g + ' want ' + w);
    console.log('PASS ' + name);
}

// 造一条只有真实路线、无关键点的老数据：3 个沿路点
const path = [
    { lat: 34.10, lng: 113.10 },
    { lat: 34.11, lng: 113.12 },
    { lat: 34.12, lng: 113.14 },
];
const v = routeMapView([], path);

// 核心：无关键点也能画线，且点数=真实路线点数（曲线而非直线兜底）
check('无关键点仍画线', v.lines.length, 1);
check('用真实路线的点数', v.lines[0].points.length, 3);
check('首尾标记数', v.markers.length, 2);
check('首标记起点', v.markers[0].callout.content, '起点');
check('末标记终点', v.markers[1].callout.content, '终点');
check('视野含全部路线点', v.includePoints.length, 3);

// 关键点+真实路线都在时：优先真实路线画曲线，标记用关键点
const pts = [{ lat: 34.10, lng: 113.10, name: '家' }, { lat: 34.12, lng: 113.14, name: '龙池' }];
const v2 = routeMapView(pts, path);
check('两者都有时优先路线路点', v2.lines[0].points.length, 3);
check('标记用关键点名称', v2.markers[1].callout.content, '终点 · 龙池');

// 只有关键点、无真实路线：回退直线
const v3 = routeMapView(pts, []);
check('无路线回退直线', v3.lines[0].points.length, 2);

// 都没有：空视图
const v4 = routeMapView([], []);
check('全空返回空线条', v4.lines.length, 0);

console.log('ROUTE CURVE ASSERTIONS PASS');
