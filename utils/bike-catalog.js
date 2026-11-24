// 车型库：主流摩托车品牌 + 常见型号。
// 纯本地数据与搜索，零网络请求——代开发小程序无法配置服务器域名，不能请求外部车型 API。
// 搜索支持中文品牌 / 英文品牌别名 / 型号 / 大小写（如 川崎、kawasaki、Ninja、400 都能命中）。

// 品牌分组：brand 中文品牌名，en 英文/拼音别名（便于搜索），models 常见型号。
const GROUPS = [
    {
        brand: '本田', en: 'honda', models: [
            'CB400', 'CB500F', 'CB650F', 'CB650R', 'CB1000R', 'CB1100', 'CBF150R', 'CBF190R',
            'CBR150R', 'CBR400R', 'CBR500R', 'CBR600RR', 'CBR650R', 'CBR1000RR-R',
            'CB500X', 'NC750X', 'VFR800X', 'XL750 Transalp', 'NX400',
            'GB350', 'Rebel 500', 'Rebel 1100', 'Monkey', 'Super Cub C125',
            'Gold Wing 金翼', 'F6B', 'PCX160', 'NSS350', 'ADV350', 'SH300i',
        ],
    },
    {
        brand: '五羊本田', en: 'wuyang honda', models: [
            '幻影150', '锋翼150', '佳御110', '睿御110', '净原V3', '统御125', '雅志125',
        ],
    },
    {
        brand: '新大洲本田', en: 'sundiro honda', models: [
            'CBF150R', '战鹰150', '锐猛150', '焰影150', 'EX125', 'Dio 125',
        ],
    },
    {
        brand: '雅马哈', en: 'yamaha', models: [
            'YZF-R1', 'YZF-R3', 'YZF-R6', 'YZF-R7', 'YZF-R15', 'YZF-R125',
            'MT-03', 'MT-07', 'MT-09', 'MT-10', 'MT-15', 'MT-125', 'XSR700', 'XSR900',
            'Ténéré 700', 'Super Ténéré 1200', 'Tracer 9', 'Tracer 7',
            'VMAX', 'Bolt', 'XV950', 'Virago',
            'XMAX300', 'TMAX530', 'TMAX560', 'NMAX155', '巧格i125', '赛鹰125', '巡鹰125',
            'WR450F', 'YZ450F',
        ],
    },
    {
        brand: '川崎', en: 'kawasaki', models: [
            'Ninja400', 'Ninja500', 'Ninja650', 'Ninja ZX-4R', 'Ninja ZX-6R', 'Ninja ZX-10R', 'Ninja ZX-14R',
            'Z400', 'Z500', 'Z650', 'Z750', 'Z800', 'Z900', 'Z1000', 'Z1100',
            'Vulcan S', 'Vulcan 900', 'VN1700', 'W230', 'W800',
            'Versys 650', 'Versys 1000', 'KX250F', 'KX450F', 'KLX230', 'J300',
        ],
    },
    {
        brand: '铃木', en: 'suzuki', models: [
            'GSX250R', 'GSX-R600', 'GSX-R750', 'GSX-R1000', 'GSX-S750', 'GSX-S1000', 'GSX-8S',
            'V-Strom 250', 'V-Strom 650', 'V-Strom 1050', 'V-Strom 800DE',
            'DR300', 'DR650', 'GW250', 'DL250', 'GN125', 'EN125',
            'Hayabusa 隼', 'Intruder M1800R', 'Boulevard M109R',
            'Burgman 400', 'Burgman 650', 'Address 125', 'RM-Z450',
        ],
    },
    {
        brand: '宝马', en: 'bmw', models: [
            'R1250GS', 'R1250GS Adventure', 'R1250RT', 'R1250R', 'R1250RS',
            'R NineT', 'R NineT Scrambler', 'R NineT Urban G/S',
            'S1000RR', 'S1000R', 'S1000XR', 'M1000RR', 'M1000R',
            'F750GS', 'F850GS', 'F850GS Adventure', 'F900R', 'F900XR', 'F700GS', 'F800GS', 'F800R',
            'G310R', 'G310GS', 'K1600GT', 'K1600GTL', 'K1600B',
            'C400X', 'C400GT', 'C650GT', 'R18', 'R18 Classic',
        ],
    },
    {
        brand: '杜卡迪', en: 'ducati', models: [
            'Panigale V2', 'Panigale V4', 'Panigale V4 R',
            'Streetfighter V2', 'Streetfighter V4',
            'Monster 821', 'Monster 937', 'Monster 1100', 'Monster 1200',
            'Multistrada V2', 'Multistrada V4', 'Multistrada V4 S', 'Multistrada 950', 'Multistrada 1260',
            'Scrambler 800', 'Scrambler 1100', 'Scrambler Desert Sled',
            'Diavel V4', 'Diavel 1260', '959 Panigale', '1199 Panigale',
        ],
    },
    {
        brand: 'KTM', en: 'ktm', models: [
            '125 Duke', '200 Duke', '390 Duke', '790 Duke', '890 Duke R', '1290 Super Duke R',
            '390 Adventure', '790 Adventure', '890 Adventure', '1290 Super Adventure',
            'RC 125', 'RC 390', 'EXC 250', 'EXC 350', 'EXC 450', 'SX-F 350', 'SX-F 450',
        ],
    },
    {
        brand: '哈雷', en: 'harley davidson', models: [
            'Iron 883', 'Iron 1200', 'Forty-Eight', 'Sportster S', 'Nightster', 'Seventy-Two',
            'Fat Boy', 'Fat Bob', 'Heritage Classic', 'Softail Slim', 'Street Bob', 'Breakout', 'Low Rider S',
            'Road King', 'Road Glide', 'Street Glide', 'Electra Glide', 'Ultra Limited',
            'Pan America 1250', 'LiveWire',
        ],
    },
    {
        brand: '印第安', en: 'indian', models: [
            'Scout', 'Scout Bobber', 'Scout Sixty', 'Chief', 'Chief Bobber', 'Super Chief',
            'Chieftain', 'Roadmaster', 'Springfield', 'FTR1200', 'FTR Rally', 'Challenger', 'Pursuit',
        ],
    },
    {
        brand: '凯旋', en: 'triumph', models: [
            'Bonneville T100', 'Bonneville T120', 'Bonneville Bobber', 'Bonneville Speedmaster',
            'Street Twin', 'Street Cup', 'Street Scrambler', 'Scrambler 900', 'Scrambler 1200',
            'Trident 660', 'Tiger 800', 'Tiger 900', 'Tiger 1200',
            'Daytona 675', 'Speed Triple 1050', 'Speed Triple 1200 RS', 'Rocket 3', 'Rocket 3 GT', 'Thruxton RS',
        ],
    },
    {
        brand: '阿普利亚', en: 'aprilia', models: [
            'RS660', 'Tuono 660', 'RSV4', 'Tuono V4', 'Caponord 1200', 'Dorsoduro 900', 'SR Max 300', 'Atlantic 250',
        ],
    },
    {
        brand: '奥古斯塔', en: 'mv agusta', models: [
            'F3 675', 'F3 800', 'F4 1000', 'Brutale 800', 'Brutale 1000', 'Rush 1000', 'Turismo Veloce',
        ],
    },
    {
        brand: '贝纳利', en: 'benelli', models: [
            '502C', '752S', 'TRK502', 'TRK702', 'BN302', 'BN600', '幼狮500', '金吉拉300',
            '银刃250', '蓝宝龙300', 'Imperiale 400', 'Leoncino 500',
        ],
    },
    {
        brand: '春风', en: 'cfmoto', models: [
            '150NK', '250NK', '250SR', '400NK', '450NK', '450SR', '450SRS', '650NK',
            '675SR', '700CL-X', '700CL-X Adventure', '800NK', '800MT', '800MT-X',
            '450CL-C', 'CL-C', '400GT', '650GT',
        ],
    },
    {
        brand: '钱江', en: 'qj qjmotor', models: [
            '赛350', '赛450', '赛550', '赛600', '赛800', '赛1000',
            '闪150', '闪250', '闪300', '闪350', '闪500', '闪700',
            '鸿150', '鸿250', '骁600', '骁700', '逸250', '逸500',
        ],
    },
    {
        brand: '豪爵', en: 'haojiue haojue', models: [
            'DR300', 'DR160', 'DR150', 'DK150', 'DKS150', 'AFR125', 'USR125', 'VN100', 'UCC125', 'HJ125',
        ],
    },
    {
        brand: '无极', en: 'vxlon v-moto', models: [
            '300R', '500R', '650DS', '350T', 'CU525', '525R', '250RR', '300RR', '500DS', '650DSX',
        ],
    },
    {
        brand: '升仕', en: 'zonten', models: [
            '310R', '310V', '350R', '350V', '368K', '703R', '703RR', '启典150', '启典250',
        ],
    },
    {
        brand: '光阳', en: 'kymco', models: [
            'AK550', 'CT250', 'Xciting S400', 'DX350', 'Like180', 'People 250', '雷霆150', '豪迈125', '劲丽110',
        ],
    },
    {
        brand: '三阳', en: 'sym', models: [
            'DRG 158', 'JET 125', 'JET SL', 'Maxsym 400', 'Maxsym TL', '巡弋300', '九妹300', 'TTL300',
        ],
    },
    {
        brand: '宗申', en: 'zonsen', models: [
            'RX3', 'RX4', 'RX600', 'RT2', 'RT3', 'RE3', 'ZS125',
        ],
    },
    {
        brand: '小牛', en: 'niu', models: [
            'NXT', 'N1S', 'N1S Pro', 'Mqi', 'SQi',
        ],
    },
];

// 车型大类：没有具体型号时也可直接选类别。
const CATEGORIES = ['踏板', '街车', '跑车', '巡航', '复古', 'ADV', '越野', '旅行车', '弯梁', '小踏板', '电摩'];

// 展开为可搜索条目：{ name, brand, model, keys }
const ALL = [];
function pushBike(brand, en, model) {
    const name = (String(brand || '') + ' ' + String(model || '')).trim();
    const keys = (brand + ' ' + (en || '') + ' ' + model + ' ' + name).toLowerCase();
    ALL.push({ name: name, brand: brand || '', model: model || '', keys: keys, compact: keys.replace(/\s+/g, '') });
}
GROUPS.forEach(function (g) {
    g.models.forEach(function (m) { pushBike(g.brand, g.en, m); });
});
CATEGORIES.forEach(function (c) { pushBike('', '', c); });

// 热门推荐：进入弹层未输入关键词时展示，覆盖各品牌代表车型 + 常用类别。
const HOT_NAMES = [
    '川崎 Ninja400', '川崎 Z900', '本田 CB650R', '雅马哈 YZF-R3', '雅马哈 MT-07',
    '春风 450SR', '春风 650NK', '豪爵 DR300', '贝纳利 502C', '宝马 R1250GS',
    '杜卡迪 Panigale V2', '钱江 赛600', '本田 PCX160', '雅马哈 XMAX300', 'KTM 390 Duke',
    '哈雷 Iron 883', '凯旋 Trident 660', '铃木 GSX250R', '川崎 Ninja650', '本田 CB500X',
    '春风 250SR', '杜卡迪 Monster 937', '宝马 S1000RR', '雅马哈 Ténéré 700', '无极 CU525',
    '踏板', '街车', '跑车', '巡航', '复古', 'ADV',
];
const HOT = HOT_NAMES.map(function (n) {
    return ALL.find(function (b) { return b.name === n; });
}).filter(Boolean);

// 搜索：关键词为空返回热门；否则按 keys 子串匹配（不区分大小写）。
// limit 限定返回条数，避免一次渲染过多；默认搜索返回全部匹配（最多 200 条）。
function searchBikes(keyword, limit) {
    const q = String(keyword || '').trim().toLowerCase();
    const cap = limit > 0 ? limit : 200;
    if (!q) return HOT.slice(0, cap).map(function (b) { return b.name; });
    const qCompact = q.replace(/\s+/g, '');
    const out = [];
    for (let i = 0; i < ALL.length && out.length < cap; i++) {
        // 同时匹配带空格原文与去空格串，支持「春风450」「ninja 400」这类无/多空格输入。
        if (ALL[i].keys.indexOf(q) >= 0 || ALL[i].compact.indexOf(qCompact) >= 0) out.push(ALL[i].name);
    }
    return out;
}

// 返回品牌数量与车型总数（供展示/调试）。
function stats() {
    return { brands: GROUPS.length, models: ALL.length - CATEGORIES.length, total: ALL.length };
}

module.exports = {
    searchBikes: searchBikes,
    stats: stats,
    hot: HOT.map(function (b) { return b.name; }),
    all: ALL.map(function (b) { return b.name; }),
};
