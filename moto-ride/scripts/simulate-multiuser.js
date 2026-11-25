// 多用户 · 多场景功能仿真
// 目的：不依赖真机与云端，mock 云 SDK + wx，在内存库上加载"真实业务源码"跑全流程，
//       验证 发布/报名/签到状态机/出发结算/转交/取消/超时/权限 等分支是否正确。
// 运行：node scripts/simulate-multiuser.js
// 说明：只测前端数据层逻辑与状态机；云端 RLS 是服务端第二道安全边界，不在此仿真内。

'use strict';

const path = require('path');
const Module = require('module');

// ---------- 1. 内存数据库（实现 workbuddy-data-access 用到的链式 API） ----------
const TABLES = {};
const SEQ = {};
// 模拟云端 DEFAULT auth.uid()：这几张表 insert 时若未显式带 owner_id，用"当前登录用户"补齐。
// 真实云端由服务端根据登录态注入，前端不手传；这里用最近一次 session(u) 指定的用户模拟登录态。
const OWNER_DEFAULT_TABLES = { rides: true, ride_joiners: true, user_profiles: true };
let activeUser = null;
function rowsOf(name) {
    if (!TABLES[name]) TABLES[name] = [];
    return TABLES[name];
}
function makeQuery(name) {
    const q = {
        _op: 'list', _filters: [], _order: null, _patch: null,
        select() { return q; },
        order(col, opt) { q._order = { col, asc: !(opt && opt.ascending === false) }; return q; },
        eq(col, val) { q._filters.push([col, val]); return q; },
        insert(row) { q._op = 'insert'; q._patch = row; return q; },
        update(row) { q._op = 'update'; q._patch = row; return q; },
        delete() { q._op = 'delete'; return q; },
        then(resolve, reject) {
            return Promise.resolve().then(() => {
                const rows = rowsOf(name);
                const match = r => q._filters.every(([c, v]) => String(r[c]) === String(v));
                let out;
                if (q._op === 'insert') {
                    const id = (SEQ[name] = (SEQ[name] || 100) + 1);
                    const row = Object.assign({}, q._patch, { id });
                    if (OWNER_DEFAULT_TABLES[name] && !row.owner_id && activeUser && activeUser.id) {
                        row.owner_id = activeUser.id;
                    }
                    rows.push(row);
                    out = [Object.assign({}, row)];
                } else if (q._op === 'update') {
                    const hit = rows.filter(match);
                    hit.forEach(r => Object.assign(r, q._patch));
                    out = hit.map(r => Object.assign({}, r));
                } else if (q._op === 'delete') {
                    const idx = rows.map((r, i) => match(r) ? i : -1).filter(i => i >= 0);
                    out = idx.map(i => Object.assign({}, rows[i]));
                    idx.reverse().forEach(i => rows.splice(i, 1));
                } else {
                    out = rows.filter(match).map(r => Object.assign({}, r));
                    if (q._order) out.sort((a, b) => {
                        const av = a[q._order.col], bv = b[q._order.col];
                        const c = av < bv ? -1 : (av > bv ? 1 : 0);
                        return q._order.asc ? c : -c;
                    });
                }
                return { data: out, error: null };
            }).then(resolve, reject);
        },
    };
    return q;
}
const CLOUD = {
    database: { from: name => makeQuery(name) },
    auth: {
        getSession() { return Promise.resolve({ session: null, error: null }); },
    },
};

// ---------- 2. mock 全局 wx 与云 SDK require ----------
const storage = {};
global.wx = {
    getStorageSync(k) { return storage[k]; },
    setStorageSync(k, v) { storage[k] = v; },
    removeStorageSync(k) { delete storage[k]; },
    vibrateShort() {},
    showToast() {},
};
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === '@tencent-ai/workbuddy-cloud-sdk/miniprogram') {
        return { createMiniProgramWorkBuddyCloud: () => CLOUD };
    }
    return origLoad.apply(this, arguments);
};

// ---------- 3. 加载真实数据层源码 ----------
const ROOT = path.resolve(__dirname, '..');
const store = require(path.join(ROOT, 'utils/ride-store.js'));
const riderRecords = require(path.join(ROOT, 'utils/rider-records.js'));
const checkinStore = require(path.join(ROOT, 'utils/checkin-store.js'));
const indexSrc = require('fs').readFileSync(path.join(ROOT, 'pages/index/index.js'), 'utf8');
const detailSrc = require('fs').readFileSync(path.join(ROOT, 'pages/detail/detail.js'), 'utf8');

// ---------- 4. 测试框架 ----------
let PASS = 0, FAIL = 0;
const failures = [];
function ok(cond, label, extra) {
    if (cond) { PASS++; console.log('  PASS ' + label); }
    else { FAIL++; failures.push(label + (extra ? ' :: ' + extra : '')); console.log('  FAIL ' + label + (extra ? ' :: ' + extra : '')); }
}
function section(title) { console.log('\n=== ' + title + ' ==='); }
const flush = () => new Promise(r => setTimeout(r, 0));
function today() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}
function session(u) { activeUser = u; return { user: u }; }
const USERS = {
    u1: { id: 'u1', name: '甲发起', avatarUrl: '' },
    u2: { id: 'u2', name: '乙摩友', avatarUrl: '' },
    u3: { id: 'u3', name: '丙摩友', avatarUrl: '' },
    u4: { id: 'u4', name: '丁摩友', avatarUrl: '' },
};
function form(title, date, max, extra) {
    return Object.assign({
        title, rideDate: date, meetTime: '09:00', meetPoint: '集合点',
        destinationPoint: '目的地', destinationAddress: '', destinationLat: null, destinationLng: null,
        city: '成都', bikeType: '不限', maxRiders: max, note: '',
    }, extra || {});
}

async function main() {
    const T = today();

    // ===== 场景 A：发布 + 多用户报名 + 满员 + 权限 =====
    section('A 发布 / 报名 / 满员 / 权限');
    const created = await store.create(form('晨骑A', T, 3), session(USERS.u1));
    ok(!created.error && created.data && created.data.id, '发起人发布活动成功');
    const A = (await store.getById(created.data.id)).data;
    ok(A.ownerId === 'u1', 'owner_id = 发起人');
    ok(riderRecords.countFor(A.id, A.maxRiders) === 1, '发布后发起人自动占 1 席 (1/3)');

    let r = await store.join(A, session(USERS.u2));
    ok(!r.error, '乙报名成功');
    r = await store.join(A, session(USERS.u3));
    ok(!r.error, '丙报名成功');
    await flush();
    const A2 = (await store.getById(A.id)).data;
    ok(riderRecords.countFor(A.id, A2.maxRiders) === 3, '三人报名后名单 3 人 (3/3)');
    ok(A2.spotsLeft === 0, '满员 spotsLeft=0');
    r = await store.join(A2, session(USERS.u4));
    ok(r.error && r.error.code === 'FULL', '满员后丁报名被拒 (FULL)', r.error && r.error.code);
    // 重复报名去重：直接 addJoiner 同一 uid
    riderRecords.addJoiner(A.id, A2, { id: 'u2', name: '乙摩友' });
    ok(riderRecords.countFor(A.id, A2.maxRiders) === 3, '同一用户重复报名不产生重复记录');
    // 权限：非发起人不能延迟出发 / 改路线
    r = await store.delayDeparture(A2, session(USERS.u2), 15);
    ok(r.error && r.error.code === 'NO_PERMISSION', '非发起人延迟出发被拒');
    r = await store.updateRoute(A2, session(USERS.u2), 'x', []);
    ok(r.error && r.error.code === 'NO_PERMISSION', '非发起人改路线被拒');

    // ===== 场景 B：签到状态机 + 汇总 =====
    section('B 签到状态机 / 汇总');
    await checkinStore.load(A.id);
    await checkinStore.mark(A.id, 'u2', 'onway', USERS.u2);
    let s = checkinStore.summary(A.id, riderRecords.listJoiners(A.id, '', 3));
    ok(s.onway === 1, '乙报在途 → onway=1');
    await checkinStore.mark(A.id, 'u2', 'delayed', USERS.u2);
    s = checkinStore.summary(A.id, riderRecords.listJoiners(A.id, '', 3));
    ok(s.delayed === 1 && s.onway === 0, '在途→晚到 → delayed=1,onway=0');
    await checkinStore.mark(A.id, 'u2', 'arrived', USERS.u2);
    s = checkinStore.summary(A.id, riderRecords.listJoiners(A.id, '', 3));
    ok(s.arrived === 1 && s.delayed === 0, '晚到→已到 → arrived=1,delayed=0（晚到后随时可到）');
    await checkinStore.mark(A.id, 'u1', 'arrived', USERS.u1);
    await checkinStore.mark(A.id, 'u3', 'absent', USERS.u3);
    s = checkinStore.summary(A.id, riderRecords.listJoiners(A.id, '', 3));
    ok(s.arrived === 2 && s.absent === 1 && s.pending === 0 && s.total === 3,
        '汇总 arrived=2,absent=1,pending=0,total=3', JSON.stringify(s));

    // 页面层状态机转移表（从 detail.js 源码解析）
    const m = detailSrc.match(/const allowed = \{([\s\S]*?)\n        \};/);
    ok(!!m, 'detail.js 存在 allowed 转移表');
    if (m) {
        const a = Function('return {' + m[1] + '}')();
        const exp = { '': ['onway'], onway: ['arrived', 'delayed'], delayed: ['arrived'], arrived: [], absent: [] };
        let allOk = true;
        for (const k in exp) {
            const g = (a[k] || []).slice().sort().join(',');
            const e = exp[k].slice().sort().join(',');
            if (g !== e) { allOk = false; console.log('    转移偏差 ' + JSON.stringify(k) + ' -> ' + g + ' 期望 ' + e); }
        }
        ok(allOk, '状态机转移表正确（晚到仅从在途进入、晚到可转已到、已到/违约终态）');
    }

    // ===== 场景 C：出发结算 + 履约率 =====
    section('C 出发结算 / 履约率');
    r = await store.end(A2, session(USERS.u2));
    ok(r.error && r.error.code === 'NO_PERMISSION', '非发起人不能确认出发');
    r = await store.end((await store.getById(A.id)).data, session(USERS.u1));
    ok(!r.error, '发起人确认出发成功');
    const AE = (await store.getById(A.id)).data;
    ok(AE.status === 'ended' && AE.endedBy === 'u1', '活动状态=ended 且记录确认人');
    r = await store.join(AE, session(USERS.u4));
    ok(r.error && r.error.code === 'ENDED', '已出发活动停止报名 (ENDED)');
    await riderRecords.loadDeparted();
    ok(riderRecords.outcomeOf(A.id, 'u1') === 'attended', '已到达的甲 → attended');
    ok(riderRecords.outcomeOf(A.id, 'u2') === 'attended', '晚到转已到的乙 → attended');
    ok(riderRecords.outcomeOf(A.id, 'u3') === 'absent', '标无法到达的丙 → absent');
    const rec1 = riderRecords.recordsOf('u1');
    const rec3 = riderRecords.recordsOf('u3');
    ok(rec1.stats.rate === 100, '甲履约率 100%', JSON.stringify(rec1.stats));
    ok(rec3.stats.rate === 0 && rec3.stats.breachRate === 100, '丙违约率 100%', JSON.stringify(rec3.stats));

    // ===== 场景 D：取消不计违约 =====
    section('D 取消活动 / 不计违约');
    const cr = await store.create(form('夜骑B', T, 3), session(USERS.u2));
    const B0 = (await store.getById(cr.data.id)).data;
    await store.join(B0, session(USERS.u3));
    await flush();
    r = await store.cancelRide(B0, session(USERS.u3));
    ok(r.error && r.error.code === 'NO_PERMISSION', '非发起人不能取消活动');
    r = await store.cancelRide(B0, session(USERS.u2));
    ok(!r.error, '发起人取消活动成功');
    const B1 = (await store.getById(B0.id)).data;
    ok(B1.status === 'cancelled', '活动状态=cancelled');
    await riderRecords.loadDeparted();
    ok(riderRecords.outcomeOf(B0.id, 'u2') === null && riderRecords.outcomeOf(B0.id, 'u3') === null,
        '取消活动不写结算 → 任何人都不计违约');
    const rec2 = riderRecords.recordsOf('u2');
    ok(!rec2.history.some(h => h.rideId === B0.id && h.status === 'absent'), '取消不进入乙的履约分母');

    // ===== 场景 E：转交发起权 =====
    section('E 转交发起权');
    const rr = await store.create(form('周末C', T, 3), session(USERS.u1));
    const C0 = (await store.getById(rr.data.id)).data;
    await store.join(C0, session(USERS.u4));
    await flush();
    r = await store.transferOwner(C0, session(USERS.u2), USERS.u1);
    ok(r.error && r.error.code === 'NO_PERMISSION', '非发起人不能转交');
    r = await store.transferOwner(C0, session(USERS.u1), null);
    ok(r.error && r.error.code === 'NO_SUCCESSOR', '无接任人转交被拒 (NO_SUCCESSOR)');
    r = await store.transferOwner(C0, session(USERS.u1), USERS.u4);
    ok(!r.error, '转交给报名者丁成功');
    const C1 = (await store.getById(C0.id)).data;
    ok(C1.ownerId === 'u4' && C1.ownerName === '丁摩友', 'owner 更新为丁且快照名同步');
    r = await store.delayDeparture(C1, session(USERS.u4), 15);
    ok(!r.error, '新发起人丁可正常延迟出发');
    const C2 = (await store.getById(C0.id)).data;
    ok(C2.delayCount === 1, '延迟次数累加为 1');

    // ===== 场景 F：超时自动结束 =====
    section('F 超时自动结束 / 幂等');
    const past = new Date(Date.now() - 3 * 60 * 60 * 1000);
    const p2 = n => String(n).padStart(2, '0');
    const pastStr = past.getFullYear() + '-' + p2(past.getMonth() + 1) + '-' + p2(past.getDate()) + ' ' + p2(past.getHours()) + ':' + p2(past.getMinutes());
    // 未超时：集合时间设为 2 小时后（未来），不应结束
    const future = new Date(Date.now() + 2 * 60 * 60 * 1000);
    const fstr = future.getFullYear() + '-' + p2(future.getMonth() + 1) + '-' + p2(future.getDate());
    const ftime = p2(future.getHours()) + ':' + p2(future.getMinutes());
    const dr = await store.create(form('未超时D0', fstr, 3, { meetTime: ftime }), session(USERS.u1));
    const D0 = (await store.getById(dr.data.id)).data;
    r = await store.autoEndIfOverdue(D0, session(USERS.u1));
    ok(r.error && r.error.code === 'NOT_OVERDUE', '集合时间在未来 → 不自动结束 (NOT_OVERDUE)', r.error && r.error.code);
    // 超时：另建一场，手动构造 depart_at 为 3 小时前
    const dr2 = await store.create(form('超时D', fstr, 3), session(USERS.u1));
    const D0b = (await store.getById(dr2.data.id)).data;
    rowsOf('rides').find(x => String(x.id) === D0b.id).depart_at = pastStr;
    const D1 = (await store.getById(D0b.id)).data;
    r = await store.autoEndIfOverdue(D1, session(USERS.u1));
    ok(!r.error, '超过 1 小时 → 自动结束成功');
    const D2 = (await store.getById(D0b.id)).data;
    ok(D2.status === 'ended' && D2.endedBy === 'system' && D2.endedByName === '系统自动', '自动结束标记为系统');
    r = await store.autoEndIfOverdue(D2, session(USERS.u1));
    ok(r.error && r.error.code === 'ALREADY_ENDED', '重复触发自动结束被幂等拦截');
    // 延迟过的活动不自动结束
    const er = await store.create(form('延期E', past.toISOString().slice(0, 10), 3), session(USERS.u1));
    const E0 = (await store.getById(er.data.id)).data;
    rowsOf('rides').find(x => String(x.id) === E0.id).depart_at = pastStr;
    await store.delayDeparture((await store.getById(E0.id)).data, session(USERS.u1), 15);
    const E1 = (await store.getById(E0.id)).data;
    r = await store.autoEndIfOverdue(E1, session(USERS.u1));
    ok(r.error && r.error.code === 'DELAYED', '点过延迟出发的活动不自动结束 (DELAYED)');

    // ===== 场景 G：首页"今天优先"排序 =====
    section('G 首页今天优先排序');
    ok(/decorateRides\s*\(rides\)[\s\S]*?\.sort\(function \(a, b\)/.test(indexSrc), '首页 decorateRides 内含排序');
    // 复刻源码里的 groupOf + sort 做真值校验
    const groupOf = diff => diff === 0 ? 0 : (diff > 0 && diff < 9999 ? 1 : (diff < 0 ? 2 : 3));
    const cmp = (a, b) => {
        const ga = groupOf(a.dateDiff), gb = groupOf(b.dateDiff);
        if (ga !== gb) return ga - gb;
        if (ga === 1 && a.dateDiff !== b.dateDiff) return a.dateDiff - b.dateDiff;
        if (ga === 2 && a.dateDiff !== b.dateDiff) return b.dateDiff - a.dateDiff;
        const ta = String(a.meetTime || ''), tb = String(b.meetTime || '');
        if (ta !== tb) return ta < tb ? -1 : 1;
        const ca = String(a.createdAt || ''), cb = String(b.createdAt || '');
        if (ca !== cb) return ca > cb ? -1 : 1;
        return 0;
    };
    const arr = [
        { id: 'past', dateDiff: -1, meetTime: '08:00', createdAt: '' },
        { id: 'today_pm', dateDiff: 0, meetTime: '14:00', createdAt: '' },
        { id: 'tomorrow', dateDiff: 1, meetTime: '07:00', createdAt: '' },
        { id: 'today_am', dateDiff: 0, meetTime: '09:00', createdAt: '' },
        { id: 'nodate', dateDiff: 9999, meetTime: '', createdAt: '' },
    ].sort(cmp).map(x => x.id);
    ok(JSON.stringify(arr) === JSON.stringify(['today_am', 'today_pm', 'tomorrow', 'past', 'nodate']),
        '排序结果：今天(按时间) > 未来 > 过期 > 无日期', arr.join(','));

    // ===== 汇总 =====
    console.log('\n========================================');
    console.log('仿真结果：PASS ' + PASS + ' / FAIL ' + FAIL);
    if (FAIL) { console.log('失败项：\n - ' + failures.join('\n - ')); }
    console.log('========================================');
    process.exit(FAIL ? 1 : 0);
}

main().catch(e => { console.error('仿真异常：', e); process.exit(2); });
