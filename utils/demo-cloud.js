// 本地演示客户端：接口形状与 createMiniProgramWorkBuddyCloud 返回的客户端一致，
// 但数据用 wx.Storage 存在本机。仅用于云端未开通时的界面演示。
//
// ⚠️ 演示数据只保存在当前设备，不跨设备同步，不能实现真正的多人溜车。
// 云端开通后，utils/cloud.js 会自动切回真实 SDK，本文件不再被使用。
//
// 对外暴露 isDemo = true，供界面标注“演示数据”。

const RIDES_KEY = 'moto_demo_rides';
const SESSION_KEY = 'moto_demo_session';
const OTP_KEY = 'moto_demo_otp';

function storageGet(key, fallback) {
    try {
        const value = wx.getStorageSync(key);
        return value === '' || value === undefined || value === null ? fallback : value;
    } catch (e) {
        return fallback;
    }
}

function storageSet(key, value) {
    try {
        wx.setStorageSync(key, value);
    } catch (e) {
        // 演示模式下存储失败只影响本机体验，不抛出以免页面崩溃。
    }
}

function storageRemove(key) {
    try {
        wx.removeStorageSync(key);
    } catch (e) {
        // ignore
    }
}

function readRides() {
    const value = storageGet(RIDES_KEY, []);
    return Array.isArray(value) ? value : [];
}

function writeRides(rows) {
    storageSet(RIDES_KEY, rows);
}

function newId() {
    return 'demo_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
}

// 演示验证码：固定为 6 位任意数字即可通过，界面会提示。
// 真实云端使用短信验证码（sendOtp({ phone })），开通后自动切换。

function createAuth() {
    function readSession() {
        return storageGet(SESSION_KEY, null);
    }

    return {
        getSession() {
            return Promise.resolve({ session: readSession(), error: null });
        },

        sendOtp(payload) {
            const phone = payload && payload.phone ? String(payload.phone).trim() : '';
            const verificationId = newId();
            storageSet(OTP_KEY, { phone, verificationId });
            // 演示模式不真实发短信，沿用 existing 标记接口形状。
            return Promise.resolve({
                data: { verificationId, isExistingUser: false },
                error: null,
            });
        },

        verifyOtp(payload) {
            const pending = storageGet(OTP_KEY, null);
            const phone = payload && payload.phone ? String(payload.phone).trim() : '';
            const code = payload && payload.token ? String(payload.token).trim() : '';
            if (!pending || pending.phone !== phone) {
                return Promise.resolve({
                    data: null,
                    error: { code: 'INVALID_OTP', message: '请先获取当前手机号的验证码' },
                });
            }
            if (!/^\d{6}$/.test(code)) {
                return Promise.resolve({
                    data: null,
                    error: { code: 'INVALID_OTP', message: '演示模式：请输入任意 6 位数字作为验证码' },
                });
            }
            const name = '摩友' + phone.slice(-4);
            const session = {
                user: { id: 'demo_user_' + phone, name: name, phone: phone },
            };
            storageSet(SESSION_KEY, session);
            storageRemove(OTP_KEY);
            return Promise.resolve({ data: { session }, error: null });
        },

        // 与真实 SDK 同签名 signInWithWechat(code, appid)。
        // 真实模式用 wx.login 的 code 换取会话；演示模式用 code 生成稳定的用户 id。
        signInWithWechat(code, appid) {
            const raw = String(code || '');
            const openid = 'wx_' + (raw ? raw.slice(-10) : Math.random().toString(36).slice(2, 10));
            const session = {
                user: {
                    id: 'wx:' + openid,
                    name: '微信用户',
                    provider: 'wechat',
                },
            };
            storageSet(SESSION_KEY, session);
            // 真实 SDK 返回 CloudResult<CloudSession>：data 即 session 本身。
            return Promise.resolve({ data: session, error: null });
        },

        signOut() {
            storageRemove(SESSION_KEY);
            storageRemove(OTP_KEY);
            return Promise.resolve({ error: null });
        },
    };
}

// thenable query builder：把链式调用攒成一次本地操作，await 时执行。
function createQuery(table) {
    const state = {
        op: 'select',
        columns: null,
        order: null,
        where: null,
        payload: null,
    };

    const query = {
        select(columns) {
            state.columns = columns;
            return query;
        },
        order(column, options) {
            state.order = {
                column,
                ascending: !(options && options.ascending === false),
            };
            return query;
        },
        eq(column, value) {
            state.where = { column, value };
            return query;
        },
        insert(row) {
            state.op = 'insert';
            state.payload = row;
            return query;
        },
        update(row) {
            state.op = 'update';
            state.payload = row;
            return query;
        },
        delete() {
            state.op = 'delete';
            return query;
        },
        then(resolve) {
            resolve(run(table, state));
        },
    };
    return query;
}

function project(rows, columns) {
    if (typeof columns !== 'string' || columns.trim() === '') {
        return rows.slice();
    }
    const fields = columns.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
    return rows.map(function (row) {
        const out = {};
        fields.forEach(function (field) {
            if (Object.prototype.hasOwnProperty.call(row, field)) out[field] = row[field];
        });
        return out;
    });
}

function run(table, state) {
    try {
        if (table !== 'rides') {
            return { data: [], error: { code: 'DEMO_TABLE', message: '演示模式仅支持 rides 表' } };
        }
        let rows = readRides();

        if (state.op === 'insert') {
            const session = storageGet(SESSION_KEY, null);
            const row = Object.assign({}, state.payload || {});
            row.id = newId();
            row.created_at = new Date().toISOString();
            row.owner_id = session && session.user ? String(session.user.id) : 'demo_anon';
            rows.push(row);
            writeRides(rows);
            return { data: project([row], state.columns), error: null };
        }

        if (state.op === 'update') {
            let changed = 0;
            rows = rows.map(function (row) {
                if (state.where && String(row[state.where.column]) !== String(state.where.value)) {
                    return row;
                }
                changed += 1;
                return Object.assign({}, row, state.payload || {}, { id: row.id });
            });
            if (changed > 0) writeRides(rows);
            return {
                data: changed > 0 ? project(rows.filter(function (row) {
                    return !state.where || String(row[state.where.column]) === String(state.where.value);
                }), state.columns) : [],
                error: null,
            };
        }

        if (state.op === 'delete') {
            const kept = rows.filter(function (row) {
                return !(state.where && String(row[state.where.column]) === String(state.where.value));
            });
            const removed = rows.length - kept.length;
            if (removed > 0) writeRides(kept);
            return { data: removed > 0 ? [{ removed: removed }] : [], error: null };
        }

        // select
        let result = rows.filter(function (row) {
            return !state.where || String(row[state.where.column]) === String(state.where.value);
        });
        if (state.order && state.order.column) {
            const column = state.order.column;
            const ascending = state.order.ascending;
            result = result.slice().sort(function (a, b) {
                const av = a[column] == null ? '' : a[column];
                const bv = b[column] == null ? '' : b[column];
                if (av === bv) return 0;
                return (av > bv ? 1 : -1) * (ascending ? 1 : -1);
            });
        }
        return { data: project(result, state.columns), error: null };
    } catch (error) {
        return { data: null, error: { code: 'DEMO_ERROR', message: error && error.message ? error.message : '演示数据操作失败' } };
    }
}

const demoCloud = {
    auth: createAuth(),
    database: {
        from(table) {
            return createQuery(table);
        },
    },
};

module.exports = { demoCloud, isDemo: true };
