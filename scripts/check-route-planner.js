// 验证路线规划模块：polyline 前向差分解压、分段拼接、抽稀、已配 key 即时算路与失败降级。
const path = require('path');

const EXPECTED_KEY = 'TBCBZ-EHF67-VKAXB-PFGOG-UGXGK-Y6BI7';
let requestCalls = 0;
let lastReq = null;
let failMode = false;

// mock wx.request：按 from/to 生成腾讯前向差分 polyline（与真实 API 格式一致）。
function mockPoly(fromStr, toStr) {
    const a = String(fromStr).split(',').map(Number);
    const b = String(toStr).split(',').map(Number);
    return [
        Math.round(a[0] * 1e6), Math.round(a[1] * 1e6),
        Math.round((b[0] - a[0]) * 1e6), Math.round((b[1] - a[1]) * 1e6),
    ];
}
global.wx = {
    request(o) {
        requestCalls++;
        lastReq = o;
        if (failMode) { o.fail && o.fail({ errMsg: 'mock fail' }); return; }
        const d = o.data || {};
        o.success && o.success({
            data: { status: 0, result: { routes: [{ polyline: mockPoly(d.from, d.to) }] } },
        });
    },
};

const planner = require(path.join(__dirname, '..', 'utils', 'route-planner'));
const config = require(path.join(__dirname, '..', 'utils', 'map-config'));

function check(name, got, want) {
    const g = JSON.stringify(got), w = JSON.stringify(want);
    if (g !== w) throw new Error('FAIL ' + name + ': got ' + g + ' want ' + w);
    console.log('PASS ' + name);
}
function near(a, b, eps) { return Math.abs(a - b) < (eps || 1e-6); }

// 0) key 已配置且正确
check('已配置 key', config.isConfigured(), true);
check('key 值正确', config.ROUTE_KEY, EXPECTED_KEY);

// 1) polyline 解压：前向差分
const decoded = planner.decodePolyline([39900000, 116400000, 100, -200, -100, 300]);
check('解压点数', decoded.length, 3);
check('解压首点lat', near(decoded[0].lat, 39.9), true);
check('解压首点lng', near(decoded[0].lng, 116.4), true);
check('解压次点lat', near(decoded[1].lat, 39.9001), true);
check('解压次点lng', near(decoded[1].lng, 116.3998), true);
check('解压末点lat', near(decoded[2].lat, 39.9), true);
check('解压末点lng', near(decoded[2].lng, 116.4001), true);
check('解压脏数据', planner.decodePolyline([39900000, 'bad', 100, -200]), []);

// 2) 抽稀：首尾保留、等间隔
const src = Array.from({ length: 100 }, (_, i) => ({ lat: i, lng: i }));
const thinned = planner.thin(src, 10);
check('抽稀点数', thinned.length, 10);
check('抽稀首点', thinned[0].lat, 0);
check('抽稀末点', thinned[9].lat, 99);
check('不超限不抽稀', planner.thin(src.slice(0, 5), 10).length, 5);

// 3) 分段拼接：段间共用点只保留一次
const segs = [
    [{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }],
    [{ lat: 2, lng: 2 }, { lat: 3, lng: 3 }],
];
const joined = planner.joinSegments(segs);
check('拼接去重后点数', joined.length, 3);
check('拼接点序列', joined.map(p => p.lat), [1, 2, 3]);

// 4) 失败段被丢弃（绝不混入关键点直线，避免污染 route_path）
const withFail = planner.joinSegments([[{ lat: 1, lng: 1 }, { lat: 2, lng: 2 }], null]);
check('失败段不产生直线', withFail.map(p => p.lat), [1, 2]);

async function asyncChecks() {
    // 5) 已配 key：两点算路，请求带正确 key/URL，返回解压后的真实点串
    const two = await planner.planRoute([{ lat: 39.9, lng: 116.4 }, { lat: 39.91, lng: 116.41 }]);
    check('两点算路点数', two.length, 2);
    check('算路首点lat', near(two[0].lat, 39.9), true);
    check('算路末点lat', near(two[1].lat, 39.91), true);
    check('请求次数', requestCalls, 1);
    check('请求带key', lastReq.data.key, EXPECTED_KEY);
    check('请求URL为bicycling', /bicycling/.test(lastReq.url), true);

    // 6) 三点两段：拼接去重后 3 点，共发 2 次请求
    const three = await planner.planRoute([
        { lat: 39.9, lng: 116.4 }, { lat: 39.91, lng: 116.41 }, { lat: 39.92, lng: 116.42 },
    ]);
    check('三点算路点数', three.length, 3);
    check('累计请求次数', requestCalls, 3);
    check('三点序列lat', three.map(p => Math.round(p.lat * 1000) / 1000), [39.9, 39.91, 39.92]);

    // 7) 单点 / 空数组直接返回空，不发请求
    const before = requestCalls;
    check('单点返回空', await planner.planRoute([{ lat: 1, lng: 1 }]), []);
    check('空数组返回空', await planner.planRoute([]), []);
    check('单点不发请求', requestCalls, before);

    // 8) 任一段失败：整条返回空，绝不写直线进 route_path（否则真机一直显示直线）
    failMode = true;
    const failed = await planner.planRoute([{ lat: 39.9, lng: 116.4 }, { lat: 39.91, lng: 116.41 }]);
    check('失败返回空数组', failed, []);
    // 三点两段：其中一段失败也应整条放弃
    failMode = false;
    let calls = 0;
    const origRequest = global.wx.request;
    global.wx.request = function (o) {
        calls++;
        if (calls === 2) { o.fail && o.fail({ errMsg: 'mock fail' }); return; }
        origRequest(o);
    };
    const partial = await planner.planRoute([
        { lat: 39.9, lng: 116.4 }, { lat: 39.91, lng: 116.41 }, { lat: 39.92, lng: 116.42 },
    ]);
    check('部分段失败也返回空', partial, []);
    global.wx.request = origRequest;
    failMode = false;

    console.log('ROUTE PLANNER ASSERTIONS PASS');
}
asyncChecks().catch(e => { console.error(e); process.exit(1); });
