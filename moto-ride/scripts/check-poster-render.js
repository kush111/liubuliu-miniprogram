// 用 mock canvas 实际跑一遍海报绘制，确认 paint 全流程不抛异常、缓存命中
const path = require('path');
let captured = null;
global.wx = {
    getSystemInfoSync() { return { pixelRatio: 3 }; },
    canvasToTempFilePath(o) {
        captured = { w: o.width, h: o.height, dw: o.destWidth, dh: o.destHeight, type: o.fileType };
        o.success && o.success({ tempFilePath: 'file://poster-test.jpg' });
    },
};
const poster = require(path.join(__dirname, '..', 'utils/share-poster.js'));

const ctx = {
    font: '', fillStyle: '', strokeStyle: '', textAlign: '',
    createLinearGradient() { return { addColorStop() {} }; },
    fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    quadraticCurveTo() {}, closePath() {}, fill() {}, stroke() {},
    fillText() {}, save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
    measureText(s) { return { width: String(s || '').length * 20 }; },
};
const canvas = { width: 0, height: 0, getContext() { return ctx; } };

const ride = {
    id: 'r_test_1',
    title: '小龙池223休闲骑',
    dateLabel: '11月28日 周六',
    meetTime: '16:00',
    meetPoint: '正弘·奥特莱斯广场',
    destinationPoint: '郑开大道观景台',
    bikeType: '仿赛',
    joinCount: 3,
    maxRiders: 8,
    city: '郑州',
};

poster.render(ride, canvas).then((file) => {
    if (file !== 'file://poster-test.jpg') throw new Error('海报路径不符: ' + file);
    if (poster.get('r_test_1') !== 'file://poster-test.jpg') throw new Error('缓存未命中');
    if (canvas.width !== 1200 || canvas.height !== 960) throw new Error('画布尺寸不符');
    if (!captured || captured.type !== 'jpg') throw new Error('导出参数不符');
    // 长标题两行分支也要跑通
    const longRide = Object.assign({}, ride, { id: 'r_test_2', title: '超级超级超级超级超级超级长活动名称测试' });
    return poster.render(longRide, canvas);
}).then((file2) => {
    if (!file2) throw new Error('长标题海报生成失败');
    console.log('canvas.width/height =', canvas.width, canvas.height);
    console.log('导出参数 =', JSON.stringify(captured));
    console.log('POSTER RENDER PASS');
}).catch((e) => {
    console.error(e.message);
    process.exit(1);
});
