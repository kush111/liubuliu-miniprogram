// 反馈建议：写入云端 feedbacks 表。
// owner_id 由服务端 DEFAULT auth.uid() 决定，前端不提交、也不允许指定；
// status 由运营侧流转，客户端只写内容，不写状态。

const { cloud, isDemo } = require('./cloud');
const { createTableAccess } = require('./workbuddy-data-access');

const COLUMNS = [
    'id',
    'owner_id',
    'user_name',
    'category',
    'content',
    'contact',
    'system_info',
    'status',
    'created_at',
];

// 反馈类型白名单：与页面上的三个选项一一对应，非法值一律落回 'suggest'。
const CATEGORIES = ['suggest', 'bug', 'other'];

const CONTENT_MAX = 500;
const NAME_MAX = 40;
const CONTACT_MAX = 60;
const SYSTEM_MAX = 200;

const EMPTY_CONTENT_ERROR = {
    code: 'EMPTY_CONTENT',
    message: '请先写下你的建议',
};

// 演示模式只在本地模拟 rides 表，反馈没法落库。这里给出明确说明，
// 而不是把 SDK 的「仅支持 rides 表」原样抛给用户。
const DEMO_MODE_ERROR = {
    code: 'DEMO_MODE',
    message: '演示模式下不保存反馈，正式版会直接提交',
};

function text(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function clip(value, max) {
    return value.length > max ? value.slice(0, max) : value;
}

function normalizeCategory(value) {
    const raw = text(value);
    return CATEGORIES.indexOf(raw) >= 0 ? raw : 'suggest';
}

// 只提交有值的字段：空字符串不写库，避免把「没填」变成「填了空」。
function toRow(source) {
    const input = source && typeof source === 'object' ? source : {};
    const row = { category: normalizeCategory(input.category) };

    const content = clip(text(input.content), CONTENT_MAX);
    if (content !== '') row.content = content;

    const userName = clip(text(input.userName), NAME_MAX);
    if (userName !== '') row.user_name = userName;

    const contact = clip(text(input.contact), CONTACT_MAX);
    if (contact !== '') row.contact = contact;

    const systemInfo = clip(text(input.systemInfo), SYSTEM_MAX);
    if (systemInfo !== '') row.system_info = systemInfo;

    return row;
}

function fromRow(row) {
    return {
        id: row.id,
        category: row.category || 'suggest',
        content: row.content || '',
        status: row.status || 'open',
        createdAt: row.created_at || '',
    };
}

const access = createTableAccess(cloud, {
    table: 'feedbacks',
    columns: COLUMNS,
    orderBy: { column: 'created_at', ascending: false },
    fromRow: fromRow,
    toRow: toRow,
});

// 提交一条反馈。内容为空直接拒绝，不发请求。
function submit(payload) {
    const input = payload && typeof payload === 'object' ? payload : {};
    if (text(input.content) === '') {
        return Promise.resolve({ data: null, error: EMPTY_CONTENT_ERROR });
    }
    if (isDemo) {
        return Promise.resolve({ data: null, error: DEMO_MODE_ERROR });
    }
    return access.create(input);
}

module.exports = {
    CATEGORIES,
    CONTENT_MAX,
    submit,
};
