// 验证 buildActivityStatus 的四态判定、进度条动态格数与配色（在途=蓝）
const fs = require('fs');
const path = require('path');
const src = fs.readFileSync(path.join(__dirname, '..', 'pages/detail/detail.js'), 'utf8');

// 抽取 buildActivityStatus 方法体，包成可调用的函数
const start = src.indexOf('buildActivityStatus(ride, ended, cancelled, cs) {');
if (start < 0) throw new Error('未找到 buildActivityStatus');
const braceStart = src.indexOf('{', start);
let depth = 0, end = -1;
for (let i = braceStart; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
}
const body = src.slice(braceStart + 1, end);
const build = new Function('ride', 'ended', 'cancelled', 'cs', body);

function check(name, got, want) {
    if (got !== want) throw new Error('FAIL ' + name + ': got ' + JSON.stringify(got) + ' want ' + JSON.stringify(want));
    console.log('PASS ' + name);
}
const tones = (a) => (a.segs || []).map(s => s.tone).join(',');
const cs = (o) => Object.assign({ arrived: 0, onway: 0, delayed: 0, absent: 0, pending: 0, total: 0 }, o);

const ride = { maxRiders: 8, joinCount: 5 };

// 1) 报名中：格数跟随实时报名人数（5 人 → 5 格，不再是固定 8 格）
let s = build(ride, false, false, cs({ total: 5 }));
check('报名中 label', s.label, '报名中');
check('报名中 figure', s.figure, '5');
check('报名中 5人5格', s.segs.length, 5);
check('报名中全绿', tones(s), 'done,done,done,done,done');

// 2) 报名中超过 8 人：按比例压缩到 8 格
s = build({ maxRiders: 20, joinCount: 20 }, false, false, cs({ total: 20 }));
check('20人报名压到8格', s.segs.length, 8);
check('20人全绿', tones(s).split(',').every(x => x === 'done'), true);

// 3) 报名中 0 人：0 格
s = build({ maxRiders: 8, joinCount: 0 }, false, false, cs({ total: 0 }));
check('0人0格', s.segs.length, 0);

// 4) 点名中：3 人一人一格（已到1/在途1/晚到1）
s = build({ maxRiders: 8, joinCount: 3 }, false, false, cs({ arrived: 1, onway: 1, delayed: 1, total: 3 }));
check('点名3人3格', s.segs.length, 3);
check('点名3人格色', tones(s), 'done,onway,warn');
check('细分文案', s.sub, '在途1 · 晚到1');

// 5) 点名中：8 人细分
s = build(ride, false, false, cs({ arrived: 3, onway: 2, delayed: 1, pending: 2, total: 8 }));
check('点名中 label', s.label, '点名中');
check('点名中 figure', s.figure, '3');
console.log('  进度格:', tones(s));
check('在途格存在(蓝)', s.segs.some(x => x.tone === 'onway'), true);
check('晚到格存在(橙)', s.segs.some(x => x.tone === 'warn'), true);
check('已到格存在(绿)', s.segs.some(x => x.tone === 'done'), true);
check('细分文案', s.sub, '在途2 · 晚到1 · 未确认2');

// 6) 点名中超过 8 人（16 人）：压到 8 格且各色按比例都在
s = build({ maxRiders: 20, joinCount: 16 }, false, false, cs({ arrived: 8, onway: 4, delayed: 2, absent: 2, total: 16 }));
check('点名16人压到8格', s.segs.length, 8);
check('16人含绿', s.segs.some(x => x.tone === 'done'), true);
check('16人含蓝', s.segs.some(x => x.tone === 'onway'), true);
check('16人含橙', s.segs.some(x => x.tone === 'warn'), true);
check('16人含红', s.segs.some(x => x.tone === 'bad'), true);

// 7) 已出发：履约5/8，违约3
s = build(ride, true, false, cs({ arrived: 5, absent: 3, total: 8 }));
check('已出发 label', s.label, '已出发');
check('履约数', s.figure, '5');
check('违约文案', s.sub, '3 人违约');
check('违约格存在(红)', s.segs.some(x => x.tone === 'bad'), true);
check('已出发8人格数', s.segs.length, 8);

// 8) 已出发：3 人履约2 违约1 → 3 格
s = build({ maxRiders: 8, joinCount: 3 }, true, false, cs({ arrived: 2, absent: 1, total: 3 }));
check('已出发3人3格', s.segs.length, 3);
check('已出发3人格色', tones(s), 'done,done,bad');

// 9) 已取消
s = build(ride, false, true, cs({ total: 5 }));
check('已取消 label', s.label, '已取消');
check('已取消 headline', s.headline, '活动已取消');
check('已取消无数字', s.showFigure, false);

// 10) WXML/WXSS 绑定
const wxml = fs.readFileSync(path.join(__dirname, '..', 'pages/detail/detail.wxml'), 'utf8');
const w = fs.readFileSync(path.join(__dirname, '..', 'pages/detail/detail.wxss'), 'utf8');
check('WXML 绑定 tone class', /status-{{activityStatus.tone}}/.test(wxml), true);
check('WXML seg 用 item.tone', /seg-{{item.tone}}/.test(wxml), true);
check('WXSS 在途蓝 seg-onway', /\.seg-onway\s*\{\s*background:\s*#3d7fe0/.test(w), true);
check('WXSS seg 自适应 flex', /\.status-seg\s*\{[^}]*flex:\s*1/.test(w), true);

// 11) 轮询签名纳入 segs（人数变化能刷新进度条）
check('签名含 segs', src.includes('(a.segs || [])'), true);

console.log('ACTIVITY STATUS ASSERTIONS PASS');
