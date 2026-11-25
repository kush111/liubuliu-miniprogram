# moto-ride 摩友约骑小程序 · 长期项目记忆

## 工程与运行
- **运行模式（2026-11-21 定）：性能模式**——关键岗位配旗舰模型，质量最高。客户可随时说「切廉价 / 换共脑 / 切性能 / 按我配的来」切换，切换后更新本条。派活按三模式模型路由表传 model 参数。
- 工程路径：`C:/Users/zsh/WorkBuddy/2026-11-19-09-37-55/moto-ride`，原生微信小程序，app.json 注册 index/publish/detail/mine/profile/city/**ride-records**（11-24 新增，履约统计下钻列表），tabBar 仅「发现 / 我的」。
- 云端已接入：`utils/cloud.js` 已填真实 publicConfig，cloudReady=true、isDemo=false；不再静默降级演示。云应用 `wbapp_0TFHHFqc2KRSf5GzJnvX6C`。
- 云端 6 张表均建好且 RLS 开启：`rides`、`ride_joiners`、`user_profiles`、`checkins`、`departed`、`weather`。人数从报名名单派生，出发结算幂等。
- **品牌名最终「溜不溜」**（2026-11-20 由「溜车」全量替换含业务词；历经 摩友约骑→溜溜→约骑→溜车→溜不溜；项目标识 `liuche` 不变，appid/云应用 ID 非中文标识不动）。成员称呼「摩友」保留。勿再出现「溜车」字样。
- **首次登录承诺弹窗（2026-11-20 新增）**：需求原为「实名扫脸+性别自动认证」，但真扫脸需企业主体+人脸核身类目+服务端域名(此代开发小程序均无)，微信核身接口也不回传身份证/性别，故**不做真扫脸**。折中为用户选定的「实名承诺弹窗」：index 页 restore 成功后 `maybeShowPledge()` 检查本地 storage key `liuche_pledge_ack_v1`，未确认则弹「摩友公约」三条（①资料真实/性别本人选定锁定 ②报名别放鸽子 ③违约绑定个人履约档案可见），点「我已了解，认真赴约」写 storage 仅弹一次。性别仍注册时本人选、锁定不变。
- **真机域名硬约束（勿踩）**：此小程序已授权 WorkBuddy 代开发（权限集18），公众平台**无法配置服务器域名**，只能第三方接口配；且境外域名无 ICP 备案也加不进。SDK 无云函数/HTTP 代理。故小程序端**不可 wx.request 外部 API**（如天气），必须走云端表。开发者工具能看到外部请求只因关了 urlCheck。
- **天气走云端表**：`weather(city PK,temp,code,icon,text,updated_at)` 客户端只读(仅 SELECT 策略)。`scripts/fetch-weather.js`(node 服务端跑)抓 open-meteo 批量→生成 `weather_batch.b64`。`utils/weather-store.js` 从云端表按城市读+30min缓存。automation `溜车-每日天气更新`(id 430b9721-94e5-426b-ab2e-04afd7480171)每天 06:30 自动抓取写库。
- **路线功能已整体下线（2026-11-24 定稿，覆盖下方旧记录）**：发布/详情不再显示骑行路线、地图、途经点，改为只填「目的地」。rides 表补 4 列 `destination_point/address/lat/lng`（此前缺列曾致首页加载失败，已补）。旧的 route_points / route_path + OSRM 算路脚本 + 算路 automation + SCF 云资源均已停用/删除，勿再恢复。
- ~~路线坐标走云端表~~（已作废，见上）：rides.route_points、parseRoutePoints、wx.chooseLocation 逐点规划。
- ~~真实骑行路线（2026-11-21）~~（已作废，见上）：rides.route_path、scripts/fetch-routes.js、routeMapView、算路 automation。

## 关键业务口径
- 发现页只显示 `status != 'ended'`；发起人点「出发」后从首页移除，但详情/我的历史保留。
- **签到（2026-11-20 最终口径）**：取消互相签到，每个成员只能标记自己「已到」（mark 只接受 arrived/取消）。**报名后（含发起人）即可报到，取消「满员+出发时间到」门槛**：detail.js `canCheckIn = !ended && isParticipant`（不再调 checkinStore.canCheckIn）。发起人随时可「延迟出发」（delayDepart +10/20/30 分钟，ride-store.delayDeparture 推后 departAt/delayCount）或「立即出发」（confirmDepart=提前/准时发车）。出发后未标记已到者计违约（settleDeparture 里 checkStatus!=='arrived' 即 absent）。
- 出发时间 `depart_at`（rides 表，发布时=集合日期+时间，可延迟）。`checkinStore.isMeetingTimeReached/isFull/canCheckIn` 现仅数据层保留、前端不再用（勿据此误判门槛）。
- 性别只有男/女，显示用 ♂/♀，注册时一次选定后锁定不可改；选择项文案「♂ 男」「♀ 女」带文字，男蓝女粉。
- 登录面板：顺序为 头像(chooseAvatar) → 昵称(type=nickname) → 性别 → 微信一键登录。微信不静默返回头像昵称，靠用户点一下带出，不手打。
- **昵称头像（2026-11-20 上云）**：存云端 user_profiles 的 nickname/avatar_url（头像必须 base64 data URI/http），本地 app.js profile 也同步（供 session.user 发布/报名快照）。资料页头部头像昵称可点击编辑；他人资料页/详情页成员优先显示云端昵称头像。store 函数 `setProfileInfo`。
- 发起人自动算参加者：`ride-store.create` 发布时自动把发起人写进 ride_joiners（1/N），别人报名即满员，不用发起人再手动报名。
- 照片/头像存云端必须是 data URI（base64）：微信 chooseMedia/chooseAvatar 的 tempFilePath（wxfile://tmp_...）仅本次会话有效，换设备失效。读取层 `persistentPhotosOnly` 会过滤历史 wxfile 临时路径。新增 store 函数务必加进 module.exports。
- **车型多选（2026-11-20 改）**：资料车型 `bikeModels` 数组（云端 `user_profiles.bike_model` 存 JSON 串，兼容旧单字符串），上限8；store `setBikeModels`/`parseBikeModels`/`normalizeBikeModels`，`setBikeModel` 兼容别名。资料页 openBikePicker 多选弹层。**WXML 不能调 Array.join，显示用 JS 预计算 `bikeText`**。详情 joiners 用 `bikeModels.join('、')` 在 JS 里拼好在 map 里。
- **人数选项**：publish maxRiders 用 picker，选项 [2,3,4,5,6,8,10,12,15,18]，默认8，限 2~18。
- **签到/状态整合进参加人员列表（2026-11-20 最终）**：**已取消独立「集合签到」卡片**。到达状态直接显示在「参加人员」列表每行：每人状态徽标 arrived(✓已到)/delayed(⏳晚到)/空(○未到)；汇总条显示 已到/晚到/未到。`joiners = checkinStore.summary(...).list`（成员自带 checkStatus，所有人可见，包括未报名浏览者）。
  - **成员**：本人未提交时在「已到达/晚到」两按钮（markSelfStatus），**机会只有一次**（myCheckStatus 非空再点提示，需改找发起人）；其他人只读。
  - **发起人**：点状态徽标（onArrivalSlot→changeMemberStatus）可改任意人 arrived/delayed/清空，**可反复改**；发车按钮 confirmDepart(立即出发)/delayDepart(延迟)在参加人员卡内，逻辑未变。
  - `delayed`=报备晚到（不自动改发车时间）；结算仍按 `checkStatus==='arrived'?attended:absent`，晚到计违约。checkin-store 的 mark 支持 arrived/delayed/''，summary 带 delayed 计数。
  - detail 页 `POLL_INTERVAL=2000` 轮询（onHide/onUnload 清除），2s 同步别人状态/车型。ensureSession 有缓存、pollRefresh 有 _polling 防重入。data 有 `myCheckStatus`。旧方法 markMyArrival/toggleMyArrival/markCheckin 已删。
- **履约率口径**：只有已出发结算（departed）的记录才计入 attended/absent 分母；未结算（含日期已过但结算未同步）一律 upcoming 不算已参加。`recordsOf` 无日期兜底。`ride-store.end` 结算前先 `await` 拉云端最新 checkin/名单再 settleDeparture（避免陈旧缓存误判违约）。
- **活动记录公开规则（2026-11-24 最终）**：默认 `recordsPublic=true`（公开）；公开时别人可在其个人资料页看到记录；不公开则所有用户都看不到；**本人自己的资料页始终不显示活动记录**，但本人在「我的」页始终可见。
- **自动结算规则（2026-11-24 改）**：到集合时间即自动结算，删除了 `delay_count=0` 的跳过条件（此前活动 16 因 delay_count=1 被永久跳过）；时间条件 `depart_at::timestamp < now()`。automation id `57106884-3731-4b28-831c-67b355a3bd72`。存量未结算活动按用户决定不手动处理。
- **配色最终定稿（2026-11-24）**：采用 `design-preview-dark-sport.html` 暗黑运动风——深墨绿底 #161b18/#1e2621/#2a332c，荧光绿 #d8f04a 只做点缀，橙红 #ff4d3d 做主视觉（集合时间/主按钮/大数字），红色守破坏/违约/取消。荧光绿约 26 处；首页卡片席位徽章=橄榄绿底+荧光绿字、副文字灰、车型无底色灰字。
- **履约统计下钻（2026-11-24）**：「我的」页已参加/待参加/缺席三个数字可点，跳 `pages/ride-records` 列表（带 status 参数）再进详情；违约率不可点。

## 当前恢复点（2026-11-24 18:35 保存进度）
- 最新配色定稿、路线下线、活动记录公开规则、自动结算规则、履约统计下钻见上文「关键业务口径」对应条目（均为 11-24 最终口径，优先于下方 11-20 旧记录）。
- 挂起项：「点击活动详情没反应」曾派寇豆码排查，被配色需求打断未回传、未改代码；真机若复现需重查（详情页 onLoad 运行时、destination_* 新字段、新增 ride-records 页影响）。
- 未做/待定：取消报名功能、P2 四项、tabBar 图标（需 PNG 资源）。
- 所有源码改动均未提交 git、未上传体验版；待真机集中验证（自动结算/目的地/活动记录三态/P1 三项/下钻跳转/配色观感/详情点击）。
- 详细逐条见当天日志 `2026-11-24.md`。

## 历史恢复点（2026-11-20 18:32 保存进度）
- 品牌名已最终定为**「溜不溜」**（21 文件全量替换「溜车」，零残留）；项目标识 liuche/appid/云应用 ID 不动。
- 首页活动卡片：标题置顶 38rpx/800 醒目，删深墨日期仪表条（月/日/周/今天标签不再显示），集合时间保留标题下方 24rpx 小字。日期筛选/月历逻辑未动。
- 首次登录承诺弹窗已加：storage key `liuche_pledge_ack_v1`，仅首弹一次，「摩友公约」三条。真扫脸不可行已说明，用户选承诺弹窗折中，性别仍注册本人选锁定。**11-21 修复没弹出的真因：pledge-mask 曾被错嵌在 cal-mask(wx:if=calendarOpen) 内，已移到最外层。**
- 首页 section-heading 文案：标题「发现溜」、副标题「报名必须准时到位！」（11-21 改）。
- 上述改动均只改源码、已落盘（非 git 仓库），**待用户重新上传体验版真机验证**；真机两账号完整 UI 交互仍未走完。
- 详见当天日志 17:43 / 17:54 及 11-21 09:20 三条。

## 历史恢复点（2026-11-20 12:12）
- 新 AppID `wx8df72bbcec14d80a` 已写入 `project.config.json`；旧号 `wxaa53841970a9b9df` 仍冻结。云应用 `wbapp_0TFHHFqc2KRSf5GzJnvX6C` 仍 ACTIVE，publicConfig 不变。
- 云端表 5 张基础上新增列：`user_profiles`（nickname/avatar_url）、`rides`（depart_at/delay_count）。RLS 不变。
- 开发者工具已关闭域名校验；新号已扫码授权给 WorkBuddy。会话结构错位已修（`utils/cloud.js` 的 `withSessionAlias()`，勿删）。微信一键登录已打通（登录用户 `wx:oopQaxsau1tPZCHDC5YpsAbxDlbY` / 阿豪）。
- 云端全链路已数据层验证通过：发布→报名→人数派生→签到→出发→违约结算，以及本次新增的昵称头像上云/跨设备读回、自己签到、延迟出发、未到者违约。
- 源码累计改动（均模拟器验证通过）：发起人自动占名额、登录头像昵称、照片 base64 持久化、详情参加人员圆形头像+性别角标、昵称头像可编辑上云、性别文字标注、自己签到+延迟/直接出发。**都需用户重新发布体验版、两个微信重新扫码才能看到新效果**。真机两账号完整 UI 交互仍未走完。

## 校验结论
- 最新改动（昵称头像上云/性别文字/签到出发规则）：JS 语法、WXML/WXSS 编译、数据层端到端均通过。
- 历史全链路（本地/云端写入读回、发布、报名、地图选点、城市筛选、日历、群二维码、车型、性别锁定、出发结算、照片 base64、自己签到、延迟出发、违约率）已按当日日志逐项验证。
