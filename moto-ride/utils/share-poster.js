// 分享封面海报：把「当前这场活动」画成一张专属图片，作为微信分享卡片的 imageUrl。
//
// 背景：从首页卡片点「分享」时，微信默认截取当前页面（首页）当封面，好友看到的
// 是一堆活动列表而不是这一场。指定 imageUrl 后，好友看到的就是这张活动海报。
//
// 注意：onShareAppMessage 必须同步返回，图片只能提前画好缓存。因此：
//   1) 页面进入 / 列表刷新后调用 prime(rideList, query, page) 预生成并缓存；
//   2) 分享时 get(rideId) 同步取缓存路径；未命中则回退 undefined（微信截当前页）。
//
// 画布用 canvas 2d（type="2d"），页面需在 wxml 放一个隐藏 canvas：
//   <canvas type="2d" id="sharePoster" class="share-poster-canvas"></canvas>
// 样式：position:fixed; left:-9999px; top:0; width:600px; height:480px;

const W = 600;
const H = 480;
const cache = {}; // rideId -> 本地临时图片路径
const drawing = {}; // rideId -> true，防止同一活动重复绘制

function text(ctx, str, x, y, font, color, maxWidth) {
    ctx.font = font;
    ctx.fillStyle = color;
    if (maxWidth) {
        let s = String(str == null ? '' : str);
        if (ctx.measureText(s).width <= maxWidth) {
            ctx.fillText(s, x, y);
            return;
        }
        while (s.length && ctx.measureText(s + '…').width > maxWidth) s = s.slice(0, -1);
        ctx.fillText(s + '…', x, y);
    } else {
        ctx.fillText(String(str == null ? '' : str), x, y);
    }
}

function roundRect(ctx, x, y, w, h, r, fill, stroke) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

// 把活动数据画到画布上
function paint(ctx, r) {
    r = r || {};
    // 深墨背景 + 暖橙光带，呼应品牌机械仪表质感
    const bg = ctx.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, '#1b1d21');
    bg.addColorStop(0.55, '#262b35');
    bg.addColorStop(1, '#14161b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // 右侧斜向橙色装饰光带
    ctx.save();
    ctx.translate(W, 0);
    ctx.rotate(-0.45);
    const glow = ctx.createLinearGradient(0, 0, 0, 260);
    glow.addColorStop(0, 'rgba(255,90,31,0.28)');
    glow.addColorStop(1, 'rgba(255,90,31,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, 260, W);
    ctx.restore();

    // 顶部品牌条
    roundRect(ctx, 36, 34, 132, 40, 20, '#ff5a1f');
    text(ctx, '溜车不', 102, 62, 'bold 22px sans-serif', '#ffffff', 108);
    text(ctx, '找到同路的', 184, 62, '20px sans-serif', 'rgba(255,255,255,.62)', 150);

    // 活动标题（大号、最多两行）
    const title = String(r.title || '一起溜车');
    const titleFont = 'bold 44px sans-serif';
    ctx.font = titleFont;
    if (ctx.measureText(title).width <= W - 72) {
        text(ctx, title, 36, 150, titleFont, '#ffffff', W - 72);
    } else {
        let line1 = '', line2 = '';
        for (let i = 0; i < title.length; i++) {
            if (ctx.measureText(line1 + title[i]).width <= W - 72 && line1.length < 9) line1 += title[i];
            else line2 += title[i];
        }
        text(ctx, line1, 36, 140, titleFont, '#ffffff', W - 72);
        text(ctx, line2, 36, 192, titleFont, '#ffffff', W - 72);
    }

    // 荧光绿分隔线（仪表读数感）
    ctx.fillStyle = '#d8ff3e';
    ctx.fillRect(36, 226, 64, 5);

    // 日期 + 时间（等宽仪表数字感）
    const datePart = r.dateLabel ? String(r.dateLabel) : String(r.rideDate || '');
    const meet = r.meetTime ? String(r.meetTime) : '';
    const meta = [datePart, meet ? meet + ' 集合' : ''].filter(Boolean).join('  ·  ');
    text(ctx, meta, 36, 276, "bold 26px 'SF Mono', Menlo, Consolas, monospace", '#d8ff3e', W - 72);

    // 集合地点
    text(ctx, '📍 ' + (r.meetPoint || '待定'), 36, 326, '24px sans-serif', '#f2f3f5', W - 72);
    // 目的地位置
    const dest = r.destinationPoint || r.destination || '';
    if (dest) text(ctx, '🏁 ' + dest, 36, 370, '22px sans-serif', 'rgba(255,255,255,.7)', W - 72);

    // 底部：车型 / 人数 / 城市
    const chips = [];
    if (r.bikeType) chips.push(String(r.bikeType));
    if (r.maxRiders) chips.push((r.joinCount || 0) + '/' + r.maxRiders + ' 人');
    if (r.city && r.city !== '全国') chips.push(String(r.city));
    let cx = 36;
    chips.forEach(function (c) {
        ctx.font = '20px sans-serif';
        const w = ctx.measureText(c).width + 32;
        if (cx + w > W - 36) return;
        roundRect(ctx, cx, 404, w, 40, 20, 'rgba(255,255,255,.10)');
        text(ctx, c, cx + 16, 431, '20px sans-serif', '#ffffff', w - 32);
        cx += w + 12;
    });
}

// 为单场活动生成海报，返回 Promise<本地图片路径>；失败返回空串。
function render(ride, canvas) {
    return new Promise(function (resolve) {
        if (!ride || !ride.id || !canvas) return resolve('');
        const ctx = canvas.getContext && canvas.getContext('2d');
        if (!ctx) return resolve('');
        try {
            let dpr = 1;
            try { dpr = (wx.getSystemInfoSync().pixelRatio || 1); } catch (e) { dpr = 1; }
            dpr = Math.min(2, Math.max(1, dpr));
            canvas.width = W * dpr;
            canvas.height = H * dpr;
            ctx.scale(dpr, dpr);
            paint(ctx, ride);
            wx.canvasToTempFilePath({
                canvas: canvas,
                x: 0, y: 0, width: W * dpr, height: H * dpr,
                destWidth: W * 2, destHeight: H * 2,
                fileType: 'jpg',
                quality: 0.9,
                success: function (res) {
                    cache[String(ride.id)] = res.tempFilePath;
                    drawing[String(ride.id)] = false;
                    resolve(res.tempFilePath);
                },
                fail: function () {
                    drawing[String(ride.id)] = false;
                    resolve('');
                },
            });
        } catch (e) {
            drawing[String(ride.id)] = false;
            resolve('');
        }
    });
}

// 预生成：传入活动数组、SelectorQuery 的 in(page) 作用域、canvas 节点 id。
// 只预生成列表前若干场（默认 6 场），避免首屏大量绘制。
function prime(rides, page, canvasId) {
    const list = ( Array.isArray(rides) ? rides : [] ).slice(0, 6);
    if (!list.length || !page || !page.createSelectorQuery) return;
    list.forEach(function (ride) {
        const key = String(ride && ride.id || '');
        if (!key || cache[key] || drawing[key]) return;
        drawing[key] = true;
        page.createSelectorQuery().in(page).select('#' + (canvasId || 'sharePoster'))
            .fields({ node: true, size: true })
            .exec(function (res) {
                const node = res && res[0] && res[0].node;
                if (!node) { drawing[key] = false; return; }
                render(ride, node);
            });
    });
}

// 同步取缓存图片路径，供 onShareAppMessage 使用。
function get(rideId) {
    const key = String(rideId == null ? '' : rideId);
    return cache[key] || '';
}

module.exports = { prime: prime, get: get, render: render };
