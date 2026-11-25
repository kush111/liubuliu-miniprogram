# 溜车不 · 摩友约骑小程序

面向摩托车骑友的组队骑行工具：发起活动 → 报名 → 集合签到 → 出发结算 → 履约统计。

原生微信小程序 + WorkBuddy Cloud 托管后端，无需自建服务器。

---

## 功能

| 模块 | 能力 |
|---|---|
| 发现页 | 活动列表、城市筛选、日期筛选、成员头像堆叠、分享活动卡片 |
| 发布 | 标题、目的地/集合点（地图选点）、日期时间、人数上限（2–18）、车型偏好、补充说明、城市归属 |
| 详情 | 成员状态流转、报名/满员控制、发起人发车与延迟、逐人签到、出发结算、分享 |
| 我的 | 履约统计（已参加/待参加/缺席/违约率）、已报名活动、历史活动、记录公开开关、反馈入口 |
| 资料 | 昵称头像、性别（注册时锁定）、车型多选、照片墙、履约明细 |
| 履约明细 | 按状态下钻查看每场活动的参加结果与身份（发起人/参加者） |
| 反馈 | 分类提交建议或问题，写入云端供运营查看 |

## 状态模型

活动状态（`rides.status`）：`active` 进行中 / `ended` 已出发 / `cancelled` 已取消。

签到状态（`checkins.status`）：`''` 未确认 / `onway` 在途 / `arrived` 已到达 / `delayed` 晚到 / `absent` 无法到达。

- 出发结算时，非 `arrived` 一律计入违约
- `cancelled` 的活动不产生结算，也不计入违约分母
- 发起人标记自己「无法到达」会触发转交发起权，无人接手则取消活动

## 技术栈

- 原生微信小程序（无框架、无构建）
- WorkBuddy Cloud：PostgreSQL + 行级安全（RLS）+ 匿名鉴权
- 客户端 SDK：`@tencent-ai/workbuddy-cloud-sdk`

## 目录结构

```
├── app.js / app.json / app.wxss      全局入口与配置
├── pages/
│   ├── index/        发现页（活动列表、筛选）
│   ├── publish/      发布活动
│   ├── detail/       活动详情（报名、签到、发车）
│   ├── mine/         我的（履约统计、我的活动）
│   ├── profile/      资料页（照片墙、履约记录）
│   ├── city/         城市选择
│   ├── ride-records/ 履约明细下钻
│   └── feedback/     反馈建议
├── components/login-panel/           微信一键登录 + 注册
├── utils/
│   ├── cloud.js              云端客户端（endpoint / publishableKey）
│   ├── workbuddy-data-access.js  数据访问层（按列/按条件查询）
│   ├── ride-store.js         活动读写、报名、结束、延迟、取消
│   ├── rider-records.js      报名名单、出发结算、履约统计
│   ├── checkin-store.js      签到状态机
│   ├── user-profile-store.js 用户资料（含照片墙）
│   ├── city-store.js         城市数据与筛选
│   ├── feedback-store.js     反馈提交
│   └── share-poster.js       分享封面海报（离屏 canvas）
├── images/                           tabBar 图标
└── sitemap.json
```

## 数据表（WorkBuddy Cloud / PostgreSQL）

| 表 | 用途 | 关键字段 |
|---|---|---|
| `rides` | 活动 | `owner_id`、`status`、`join_count`、`destination_*`、`meet_*`、`depart_at` |
| `ride_joiners` | 报名关系 | `ride_id`、`owner_id`、`user_name`、`ride_title`、`ride_date` |
| `checkins` | 签到记录 | `ride_id`、`target_user_id`、`status`、`marked_by` |
| `user_profiles` | 用户资料 | `owner_id`、`nickname`、`avatar_url`、`gender`、`bike_model`、`photos`、`records_public` |
| `departed` | 出发结算快照 | `ride_id`、`outcomes`（JSON：每人最终状态） |
| `feedbacks` | 用户反馈 | `category`、`content`、`contact`、`system_info` |

`owner_id` 一律由服务端按登录态填充，客户端不提交、也不允许指定。

## 本地运行

1. 微信开发者工具导入本目录
2. 填入自己的 AppID（`project.config.json` → `appid`）
3. `npm install` 后在工具里执行「构建 npm」（生成 `miniprogram_npm/`）
4. 编译预览

首次需在 `utils/cloud.js` 填入自己的云端 `endpoint` 与 `publishableKey`。

## 上线前必须完成

- [ ] 小程序备案（ICP，个人主体也需完成，有审核周期）
- [ ] 后台填写《用户隐私保护指引》，需覆盖：微信昵称头像、位置、选择位置、相册上传、用户发布内容
- [ ] 服务器域名白名单加入 `https://mp-api.app.workbuddy.host`（request 合法域名）
- [ ] 服务类目：个人主体建议「工具 > 效率」
- [ ] 关闭开发者工具「不校验合法域名」后完整回归一次，确认真机可用

## 注意事项

- `utils/cloud.js` 中的 `publishableKey` 是前端内置凭据，**本仓库应保持私有**
- `project.config.json` 的 `packOptions.ignore` 已排除 `scripts/`、`logs/`、`node_modules/` 等非运行文件
- 照片墙以 base64 存于 `user_profiles.photos`，单行体积敏感；写资料时务必只提交本次变更的列（详见 `docs/开发记录.md`）
