// 头像 / 图片地址的持久化判定与转换。
//
// 背景：微信 chooseAvatar、chooseMedia 返回的是临时路径
//   - 安卓/开发者工具：wxfile://tmp_xxx.jpg
//   - iOS：http://tmp/xxxx.jpeg
// 这两种地址只在本次会话有效，一旦被写进云端（user_profiles.avatar_url、
// rides.owner_avatar、ride_joiners.avatar_url），换设备或重启就是裂图 / 空白。
// 曾经的 bug：用 /^https?:\/\// 判断"是否持久"，http://tmp/ 被误判为网络地址，
// 于是临时路径被原样存库，头像就不显示了。这里统一给出严格判定。

// 可跨设备显示的地址：base64 data URI，或真实网络地址（排除微信 http(s)://tmp/ 临时域名）
const PERSISTENT_RE = /^(data:image\/|https?:\/\/(?!tmp\/))/i;

// 是否为可持久保存的图片地址
function isPersistentImage(value) {
    return typeof value === 'string' && PERSISTENT_RE.test(value.trim());
}

// 是否为微信本地临时路径（会话结束即失效）
function isTempImagePath(value) {
    if (typeof value !== 'string') return false;
    const v = value.trim();
    return /^wxfile:\/\//i.test(v) || /^https?:\/\/tmp\//i.test(v);
}

// 写库前统一清洗：临时路径一律当成空，宁可显示文字占位，也不存裂图地址
function normalizeImageUrl(value) {
    return isPersistentImage(value) ? String(value).trim() : '';
}

function mimeOf(filePath) {
    const m = /\.([a-zA-Z0-9]+)$/.exec(String(filePath || ''));
    const raw = m ? m[1].toLowerCase() : '';
    if (raw === 'jpg' || raw === 'jpeg') return 'jpeg';
    if (raw === 'gif') return 'gif';
    if (raw === 'webp') return 'webp';
    return 'png';
}

function readOnce(filePath) {
    return new Promise(function (resolve) {
        try {
            wx.getFileSystemManager().readFile({
                filePath: filePath,
                encoding: 'base64',
                success: function (r) { resolve(String((r && r.data) || '')); },
                fail: function () { resolve(''); },
            });
        } catch (e) {
            resolve('');
        }
    });
}

// http(s)://tmp/ 这类虚拟路径在部分机型上 readFile 读不到，
// 用 getImageInfo 先落到本地缓存路径再读一次兜底。
function localPathOf(src) {
    return new Promise(function (resolve) {
        try {
            wx.getImageInfo({
                src: src,
                success: function (r) { resolve((r && r.path) || ''); },
                fail: function () { resolve(''); },
            });
        } catch (e) {
            resolve('');
        }
    });
}

// 把本地临时路径读成 base64 data URI。已经是 data URI 或网络地址则原样返回。
// 读失败返回 ''，调用方据此提示用户重试，绝不回退成临时路径。
async function readImageAsDataUri(filePath) {
    const src = typeof filePath === 'string' ? filePath.trim() : '';
    if (!src) return '';
    if (/^data:image\//i.test(src)) return src;
    if (!isTempImagePath(src) && /^https?:\/\//i.test(src)) return src;
    let data = await readOnce(src);
    if (!data) {
        const local = await localPathOf(src);
        if (local && local !== src) data = await readOnce(local);
    }
    if (!data) return '';
    return 'data:image/' + mimeOf(src) + ';base64,' + data;
}

module.exports = {
    isPersistentImage,
    isTempImagePath,
    normalizeImageUrl,
    readImageAsDataUri,
};
