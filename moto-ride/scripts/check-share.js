// 分享标题与封面海报接入的静态断言
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const idx = fs.readFileSync(path.join(ROOT, 'pages/index/index.js'), 'utf8');
const det = fs.readFileSync(path.join(ROOT, 'pages/detail/detail.js'), 'utf8');
const poster = fs.readFileSync(path.join(ROOT, 'utils/share-poster.js'), 'utf8');
const idxWxml = fs.readFileSync(path.join(ROOT, 'pages/index/index.wxml'), 'utf8');
const detWxml = fs.readFileSync(path.join(ROOT, 'pages/detail/detail.wxml'), 'utf8');

function ok(cond, msg) {
    if (!cond) throw new Error('FAIL: ' + msg);
    console.log('PASS ' + msg);
}

// 1) 标题统一为通用邀约文案，不含活动名
function titleOf(src) {
    const m = src.match(/buildShareTitle\(\)\s*\{\s*return\s+'([^']+)'/);
    return m && m[1];
}
ok(titleOf(idx) === '找到同路的骑友，一起出发', '首页标题=' + titleOf(idx));
ok(titleOf(det) === '找到同路的骑友，一起出发', '详情标题=' + titleOf(det));
ok(!/name\.length\s*>\s*8/.test(idx) && !/溜车不 · /.test(idx), '首页不再拼接活动名');
ok(!/name\.length\s*>\s*8/.test(det) && !/溜车不 · /.test(det), '详情不再拼接活动名');

// 2) 首页卡片/菜单分享都带海报 imageUrl
ok(/imageUrl:\s*sharePoster\.get\(id\)/.test(idx), '首页卡片分享带海报');
ok(/imageUrl:\s*first \?/.test(idx), '首页菜单分享带海报');
ok(/sharePoster\.prime\(allRides/.test(idx), '首页加载后预生成海报');

// 3) 详情页接入海报
ok(/require\('\.\.\/\.\.\/utils\/share-poster'\)/.test(det), '详情引入海报模块');
ok(/imageUrl:\s*sharePoster\.get\(this\.data\.rideId\)/.test(det), '详情分享带海报');
ok(/sharePoster\.prime\(\[result\.data\]/.test(det), '详情加载后预生成海报');

// 4) 两个页面都有离屏 canvas 节点
ok(/id="sharePoster"/.test(idxWxml), '首页 wxml 有海报画布');
ok(/id="sharePoster"/.test(detWxml), '详情 wxml 有海报画布');

// 5) 海报模块关键点
ok(/prime:\s*prime/.test(poster) && /get:\s*get/.test(poster), '海报模块导出 prime/get');
ok(/canvasToTempFilePath/.test(poster), '海报导出临时图片');
ok(/找到同路的/.test(poster), '海报含品牌邀约文字');

console.log('ALL SHARE ASSERTIONS PASS');
