# 云端骑行路线算路 — 执行历史

## 2026-11-21 10:28 (GMT+8)
- 查询 rides：1 场待算路活动（id=10，2 个途经点：正商·航海广场A座 → 小龙池，郑州）。
- 脚本 `node scripts/fetch-routes.js` 执行成功，OSRM 算路正常，无兜底告警；生成 180 个路线点，写出 routes_output.sql 与 routes_output.b64（8444 字节）。
- 写回：以 sqlBase64 方式执行批量 UPDATE 成功。
- 验证：`SELECT id, length(route_path) FROM rides WHERE length(route_points)>0` → id=10, len=6259（>0），写回确认成功。
- 备注：b64 单行超长，Read 工具会截断；用 `fold -w 1000 ... | nl -ba` 分 9 块读取后顺序拼接（8×1000+444=8444）即可完整传参。routes_input.json 原有内容即本次查询结果，重新写入为幂等操作。

## 2026-11-21 11:29 (GMT+8)
- 查询 rides：1 场待算路活动（id=11，2 个途经点：正商·航海广场A座 → 高玮削面馆，郑州）。
- 覆盖写入 routes_input.json（替换上次 id=10）；脚本执行成功，OSRM 算路正常、无兜底告警；生成 180 个路线点，routes_output.b64 共 8460 字节。
- 写回：以 sqlBase64 方式执行批量 UPDATE 成功。
- 验证：SELECT id, length(route_path) → id=11, len=6270（>0），写回确认成功。route_points 未改动。
- 备注：本次用 `cat scripts/routes_output.b64` 单行读取即完整返回（8460 字符未被截断），比 fold 分块拼接更省事，后续可优先用此方式。

## 2026-11-21 12:31 (GMT+8)
- 查询 rides：`{"rides":null}`，无待算路活动（当前无 route_points 非空记录）。按约定跳过写文件、脚本算路与写库。
- 验证查询：`SELECT id, length(route_path) FROM rides WHERE length(route_points)>0` → `[]`，确认无活动，无需写回。
- 未改动任何云端表或项目代码，未产出交付文件。

## 2026-11-21 13:32 (GMT+8)
- 查询 rides：`{"rides":null}`，无待算路活动（无 route_points 非空记录）。
- 按约定跳过写 routes_input.json、脚本算路与写库；验证查询 `SELECT id, length(route_path) FROM rides WHERE length(route_points)>0` → `[]`，确认无需写回。
- 未改动任何云端表或项目代码，未产出交付文件。

## 2026-11-21 14:37 (GMT+8)
- 查询 rides：1 场待算路活动（id=12，2 个途经点：正商·航海广场A座 → 小龙池，郑州）。
- 覆盖写入 routes_input.json（替换上次 id=11）；脚本执行成功，OSRM 算路正常、无兜底告警；生成 180 个路线点，routes_output.b64 共 8448 字节。
- 写回：以 sqlBase64 方式执行批量 UPDATE 成功。
- 验证：`SELECT id, length(route_path) FROM rides WHERE length(route_points)>0` → id=12, len=6262（>0），写回确认成功。route_points 未改动。
- 备注：继续用 `cat scripts/routes_output.b64` 单行读取（8448 字符未截断），直接作为 sqlBase64 传参成功。

## 2026-11-21 15:39 (GMT+8)
- 查询 rides：1 场待算路活动（id=12，2 个途经点：正商·航海广场A座 → 小龙池，郑州），与 14:37 那次相同。
- 覆盖写入 routes_input.json（幂等）；脚本执行成功，OSRM 算路正常、无兜底告警；生成 180 个路线点，routes_output.b64 共 8448 字节。
- 写回：sqlBase64 批量 UPDATE 成功；验证 `SELECT id, length(route_path)` → id=12, len=6262（>0），route_points 未改动。
- 备注：`cat scripts/routes_output.b64` 单行读取完整返回，直接传参成功。

## 2026-11-21 16:41 (GMT+8)
- 查询 rides：1 场待算路活动（id=12，2 个途经点：正商·航海广场A座 → 小龙池，郑州），与 15:39 那次相同。
- 覆盖写入 routes_input.json（幂等）；脚本执行成功，OSRM 算路正常、无兜底告警；生成 180 个路线点，routes_output.b64 共 8448 字节。
- 写回：sqlBase64 批量 UPDATE 成功；验证 `SELECT id, length(route_path)` → id=12, len=6262（>0），route_points 未改动。

## 2026-11-21 17:43 (GMT+8)
- 查询 rides：1 场待算路活动（id=12，2 个途经点：正商·航海广场A座 → 小龙池，郑州），与 15:39/16:41 两次相同。
- 覆盖写入 routes_input.json（幂等）；脚本执行成功，OSRM 算路正常、无兜底告警；生成 180 个路线点，routes_output.b64 单行约 8448 字节。
- 写回：sqlBase64 批量 UPDATE 成功（返回 []）；验证 `SELECT id, length(route_path)` → id=12, len=6262（>0），route_points 未改动。
- 备注：`cat scripts/routes_output.b64` 单行读取完整未截断，直接作为 sqlBase64 传参成功。未产出需交付的成品文件。

## 2026-11-23 09:00 (GMT+8)
- 查询 rides：1 场待算路活动（id=13，3 个途经点：正商·航海广场A座 → 郑州住房公积金管理中心铁路分中心 → 機車精酿，郑州）。首次出现 3 途经点活动。
- 覆盖写入 routes_input.json；脚本执行成功，OSRM 算路正常、无兜底告警；生成 65 个路线点（3 点路线，抽稀后仍 ≤180），routes_output.b64 共 3104 字节。
- 写回：sqlBase64 批量 UPDATE 成功（返回 []）；验证 `SELECT id, length(route_path)` → id=13, len=2253（>0），写回确认成功，route_points 未改动。
- 备注：`cat scripts/routes_output.b64` 单行完整读取，直接传参成功。未产出需交付的成品文件。

## 2026-11-23 10:10 (GMT+8)
- 查询 rides：1 场待算路活动（id=13，3 个途经点：正商·航海广场A座 → 郑州住房公积金管理中心铁路分中心 → 機車精酿，郑州），与 09:00 那次相同，纯幂等重算。
- 覆盖写入 routes_input.json；脚本执行成功，OSRM 算路正常、无兜底告警；生成 65 个路线点，JSON 长度 2253，routes_output.b64 共 3104 字节。
- 【重要坑】本次 `sqlBase64` 整串手工传参连续 2 次报 `illegal base64 data`（byte 1474 / byte 120）：长串复制时把 `ImxuZyI6`（lng 片段）误写成其他形式、且 fold 拼接时混入空格。历史多次成功是运气好，长串整体复制不可靠。
- 解决方案：改用**分段字符串拼接写回**。用 node 把 JSON 按每 10 点切成 7 段，生成 `SEG1: SET route_path='[...'` + `SEG2~6: SET route_path = route_path || '...'` + `SEG7: ...']'`，每段约 340 字符，用明文 `sql` 参数逐段顺序执行，7 段全部成功。此法对长 JSON 写回更稳，后续优先采用。
- 验证：`SELECT id, length(route_path), json_array_length(route_path::json), length(route_points)` → id=13, len=2253, pts=65, rp_len=212，写回完整且 route_points 未改动。未产出需交付的成品文件。

## 2026-11-23 11:16 (GMT+8)
- 查询 rides：2 场待算路活动（id=13 旧活动 3 途经点；id=14 新活动 3 途经点：京馆涮北京馆涮羊肉(管城区委店) → 正商·航海广场A座 → 小龙池）。
- 覆盖写入 routes_input.json（含 2 条）；脚本执行成功，OSRM 正常、无兜底告警；id=13 生成 65 点、id=14 生成 180 点（已达 180 抽稀上限），routes_output.b64 共 11488 字节。
- 【长串写回】因 b64 超长沿用分段明文 SQL 拼接：用 node 按每 1000 字符切 10 段（id13×3 + id14×7），逐段 `sql` 参数顺序执行。
- 【新坑】分段时手工把某段末尾的 SQL 结束单引号 `'` 误写成 `"`，导致 `unterminated quoted string` 报错（未产生写入）；对照脚本输出修正该段后重跑成功。教训：分段末尾常恰好切在 `\"lng` 之类半截 token，收尾的 `'` 极易漏写/写错，粘贴时务必核对每段首尾。
- 验证（加强版）：DB 查询 id/len/pts/md5/rp_len → id=13 len=2253 pts=65 md5=dbdfe61323c81ca08a8461a93415743d rp_len=212；id=14 len=6270 pts=180 md5=2251c11c02a9ca5cbc66f97d02dd1b8e rp_len=195。两场 md5 与本地 routes_output.sql 提取的 JSON 完全一致，零截断零篡改，route_points 未改动。
- 备注：新增 md5 校验作为写回后验证手段，比仅看 len>0 更可靠，后续沿用。未产出需交付的成品文件。

## 2026-11-23 12:19 (GMT+8)
- 查询 rides：1 场待算路活动（id=13，3 途经点：正商·航海广场A座 → 郑州住房公积金管理中心铁路分中心 → 機車精酿，郑州），与此前 09:00/10:10/11:16 的 id=13 相同，纯幂等重算。
- 覆盖写入 routes_input.json（仅 id=13，替换上次 13+14）；脚本执行成功，OSRM 正常、无兜底告警；生成 65 点，routes_output.b64 共 3104 字节。
- 写回：沿用分段明文 SQL（临时 node 脚本按每 10 点切 7 段，SEG1 用 `=`、SEG2~7 用 `route_path ||`），逐段执行全部成功。
- 验证：id=13 len=2253 pts=65 md5=dbdfe61323c81ca08a8461a93415743d rp_len=212；本地 routes_output.sql 提取 JSON 的 md5/长度完全一致，零截断零篡改，route_points 未改动。
- 备注：临时脚本 _gen_segments_tmp.js/_segments_tmp.json 用后已删除。未产出需交付的成品文件。

## 2026-11-23 13:21 (GMT+8)
- 查询 rides：2 场待算路活动（id=13 旧活动 3 途经点；id=15 新活动 3 途经点：正商·航海广场A座 → 杨记清芳牛肉拉面(朝凤路店) → 小龙池，末段约 40km 长距离）。
- 覆盖写入 routes_input.json（含 2 条）；脚本执行成功，OSRM 正常、无兜底告警；id=13 生成 65 点，id=15 生成 180 点（达上限），routes_output.b64 共 11480 字节。本地 md5：id13=dbdfe61323c81ca08a8461a93415743d，id15=a499e85a43b2e3c483aa5acc3fe04c33。
- 写回：沿用分段明文 SQL（每 700 字符切段，id13×4 + id15×9 共 13 段），逐段顺序执行。
- 【新坑·务必核对】id15 第 1 段末尾手工传参时漏写 `{"` 两字符（正确收尾应为 `...113.726825},{"'`，误写成 `...113.726825},'`），导致拼接后 len=6262（少 2）、JSON 非法、`route_path::json` 报 DATABASE_22P02。定位法：用 `position('坏子串' in route_path)` 找到偏移 687 确认在第 1 段末尾；修复法：`UPDATE rides SET route_path = replace(route_path,'113.726825},lat"','113.726825},{"lat"') WHERE id=15` 精准补回。教训：分段收尾若切在 `{"` 处，两个字符极易漏，粘贴后务必按 node 打印的 HEAD/TAIL（JSON.stringify 显示）逐段核对首尾。
- 验证（加强版）：id=13 len=2253 pts=65 md5=dbdfe6... rp_len=212；id=15 len=6264 pts=180 md5=a499e8... rp_len=210，两场 md5 均与本地一致、JSON 合法、route_points 未改动。
- 备注：临时 _segments_tmp.json 用后已删除。未产出需交付的成品文件。

## 2026-11-23 14:30 (GMT+8)
- 查询 rides：1 场待算路活动（id=13，3 途经点：正商·航海广场A座 → 郑州住房公积金管理中心铁路分中心 → 機車精酿，郑州），与此前多次 id=13 相同，纯幂等重算。
- 覆盖写入 routes_input.json（原含 id=13+15，本次仅 id=13）；脚本执行成功，OSRM 正常、无兜底告警；生成 65 点，本地 JSON len=2253 md5=dbdfe61323c81ca08a8461a93415743d，routes_output.b64 共 3104 字节。
- 写回：本次 `cat` 读取 b64 单行完整，直接以 sqlBase64 整串传参一次成功（返回 []），未再出现 illegal base64 data。
- 验证：id=13 len=2253 pts=65 md5=dbdfe61323c81ca08a8461a93415743d rp_len=212，与本地 md5 完全一致、JSON 合法、route_points 未改动。
- 备注：未产出需交付的成品文件。

## 2026-11-23 15:31 (GMT+8)
- 查询 rides：2 场待算路活动（id=13 幂等重算 3 途经点；id=16 新活动 3 途经点：正商·航海广场A座 → 小龙池 → 山生有杏度假酒店）。
- 覆盖写入 routes_input.json（含 2 条）；脚本执行成功，OSRM 正常、无兜底告警；id=13 生成 65 点，id=16 生成 180 点（达上限），routes_output.b64 共 11488 字节。本地 md5：id13=dbdfe61323c81ca08a8461a93415743d(len2253)，id16=db481e1211ae6e065317b7fb8d29e74c(len6270)。
- 写回：因 b64 超长沿用分段明文法——node 按每 1000 字符切 10 段（id13×3 + id16×7），SEG1/SEG4 用 `=`，其余用 `route_path ||`，逐段以 sqlBase64 顺序执行，10 段全部成功。
- 验证（加强版）：id=13 len=2253 pts=65 md5=dbdfe6… rp_len=212；id=16 len=6270 pts=180 md5=db481e… rp_len=205。两场 md5 与本地完全一致、JSON 合法、route_points 未改动。临时分段文件 _seg*.b64 用后已删除。
- 备注：未产出需交付的成品文件。

## 2026-11-23 16:35 (GMT+8)
- 查询 rides：1 场待算路活动（id=13，3 途经点：正商·航海广场A座 → 郑州住房公积金管理中心铁路分中心 → 機車精酿，郑州），与此前 09:00/10:10/12:19/14:30 的 id=13 相同，纯幂等重算；id=16 已不在待算路列表。
- 覆盖写入 routes_input.json（从 id=13+16 收敛为仅 id=13）；脚本执行成功，OSRM 正常、无兜底告警；生成 65 点，本地 JSON len=2253 md5=dbdfe61323c81ca08a8461a93415743d，routes_output.b64 共 3104 字节。
- 写回：`cat` 读取 b64 单行完整，直接以 sqlBase64 整串传参一次成功（返回 []），未出现 illegal base64 data。
- 验证（加强版）：id=13 len=2253 pts=65 md5=dbdfe61323c81ca08a8461a93415743d rp_len=212，与本地 md5 完全一致、JSON 合法、route_points 未改动。
- 备注：未产出需交付的成品文件。

## 2026-11-23 17:56 (GMT+8)
- 查询 rides：1 场待算路活动（id=13，3 途经点：正商·航海广场A座 → 郑州住房公积金管理中心铁路分中心 → 機車精酿，郑州），与此前多次 id=13 相同，纯幂等重算。
- 覆盖写入 routes_input.json（幂等）；脚本执行成功，OSRM 正常、无兜底告警；生成 65 点，本地 JSON len=2253 md5=dbdfe61323c81ca08a8461a93415743d，routes_output.b64 共 3104 字节。
- 写回：`cat` 读取 b64 单行完整，直接以 sqlBase64 整串传参一次成功（返回 []），未出现 illegal base64 data。
- 验证（加强版）：id=13 len=2253 pts=65 md5=dbdfe61323c81ca08a8461a93415743d rp_len=212，与本地 md5 完全一致、JSON 合法、route_points 未改动。
- 备注：未产出需交付的成品文件。

## 2026-11-23 18:1x (GMT+8) — 手动补算被直线污染的活动 id=17
- 背景：用户反馈真机路线仍显示直线。排查发现 id=17「小龙池666」的 route_path 只有 186 字符/3 个带 name 的关键点（直线），
  而老活动 id=10~16 都是 6000+ 字符真实曲线。根因=此前新增的「即时算路」方案（route-planner.js + map-config.js，走 wx.request 腾讯 API）
  因代开发账号配不了服务器域名在真机失败，失败兜底把关键点直线写进了 route_path，盖住了后台曲线。
- 处理：查询有 route_points 的活动得到 id=13 + id=17；写入 routes_input.json；脚本正常算出 id=13=65 点、id=17=180 点；
  用 node 按 id 拆成两条独立 UPDATE（各生成短 b64）分别写回，避免长串手抄出错。
- 验证：id=13 len=2253 pts=65；id=17 len=6258 pts=180（已由直线变为真实曲线），route_points 未改动。
- 代码修复（防复发）：route-planner.js 的 planRoute 改为「任一段失败即返回空数组」，joinSegments 去掉关键点直线兜底，
  保证失败绝不把直线写进 route_path；check-route-planner.js 断言同步更新，30 项全 PASS。
- 提醒：真机即时算路仍不可用（域名硬约束），曲线主要靠本 automation 每小时算 + 详情页 2s 轮询，属既定折中。

## 2026-11-24 09:02 (GMT+8)
- 查询 rides：1 场待算路活动（id=13，3 途经点：正商·航海广场A座 → 郑州住房公积金管理中心铁路分中心 → 機車精酿，郑州），与 11-23 多次 id=13 相同，纯幂等重算。routes_input.json 原含 id=13+17，本次覆盖收敛为仅 id=13。
- 脚本执行成功，OSRM 正常、无兜底告警；生成 65 点，本地 JSON len=2253 md5=dbdfe61323c81ca08a8461a93415743d，routes_output.b64 约 3104 字符。
- 写回：`cat` 读取 b64 单行完整，直接以 sqlBase64 整串传参一次成功（返回 []），未出现 illegal base64 data。
- 验证（加强版）：id=13 len=2253 pts=65 md5=dbdfe6… rp_len=212，与本地 md5 完全一致、JSON 合法、route_points 未改动。未产出需交付的成品文件。

## 2026-11-24 10:09 (GMT+8)
- 查询 rides：1 场待算路活动（id=13，3 途经点：正商·航海广场A座 → 郑州住房公积金管理中心铁路分中心 → 機車精酿，郑州），与 09:02 那次相同，纯幂等重算。routes_input.json 原内容与查询结果一致，覆盖写入仍为幂等操作。
- 脚本执行成功，OSRM 正常、无兜底告警；生成 65 点，本地 JSON len=2253 md5=dbdfe61323c81ca08a8461a93415743d，routes_output.b64 共 3104 字符。
- 写回：`cat` 读取 b64 单行完整，写库前用 node 校验解码（sql_len=2327、json_len=2253、points=65、md5 一致），直接以 sqlBase64 整串传参一次成功（返回 []），未出现 illegal base64 data。
- 验证（加强版）：id=13 len=2253 pts=65 md5=dbdfe6… rp_len=212，与本地 md5 完全一致、JSON 合法、route_points 未改动。未产出需交付的成品文件。

## 2026-11-24 11:13 (GMT+8)
- 查询 rides：2 场待算路活动——id=13（3 途经点，幂等重算）；id=23 新活动（4 途经点：正商·航海广场A座 → 河南中晟互联网创客大厦 → 汇泉景悦城6号院 → 藤原豆腐店(晋城店)，郑州→晋城长距离）。routes_input.json 原仅 id=13，本次覆盖为 id=13+23。
- 脚本执行成功，OSRM 正常、无兜底告警；id=13 生成 65 点、id=23 生成 180 点（达上限）。完整 routes_output.b64 共 11484 字符（CASE 批量 SQL）；本地 md5：id13=dbdfe61323c81ca08a8461a93415743d(len2253)、id23=7ea9495cce2245e0151af1682336b178(len6266)。
- 写回：因 b64 超长沿用按 id 拆分法——node 把 CASE SQL 拆成两条独立 `UPDATE ... WHERE id=N`，各自生成短 b64（id13=3068、id23=8416 字符），写入临时 _b64_13.txt/_b64_23.txt，cat 读取后分别以 sqlBase64 整串传参，两条均一次成功（返回 []）。临时文件用后已删除。
- 验证（加强版）：id=13 len=2253 pts=65 md5=dbdfe6… rp_len=212；id=23 len=6266 pts=180 md5=7ea949… rp_len=283。两场 md5 与本地完全一致、JSON 合法、route_points 未改动。未产出需交付的成品文件。

## 2026-11-24 12:16 (GMT+8)
- 查询 rides：2 场待算路活动——id=13（3 途经点，幂等重算）；id=23（4 途经点：正商·航海广场A座 → 河南中晟互联网创客大厦 → 汇泉景悦城6号院 → 藤原豆腐店(晋城店)，郑州→晋城长距离），与 11:13 那次相同。routes_input.json 内容与查询结果一致，覆盖写入为幂等操作。
- 脚本执行成功，OSRM 正常、无兜底告警；id=13 生成 65 点、id=23 生成 180 点（达上限）。完整 routes_output.b64 共 11484 字符（CASE 批量 SQL）；本地 md5：id13=dbdfe61323c81ca08a8461a93415743d(len2253)、id23=7ea9495cce2245e0151af1682336b178(len6266)。
- 写回：沿用按 id 拆分法——node 把 CASE SQL 拆成两条独立 `UPDATE ... WHERE id=N`，各自生成短 b64（id13=3068、id23=8416 字符），写入临时 _b64_13.txt/_b64_23.txt，写库前先 node 校验解码（decode_ok=true、md5 一致），cat 读取后分别以 sqlBase64 整串传参，两条均一次成功（返回 []）。临时文件用后已删除。
- 验证（加强版）：id=13 len=2253 pts=65 md5=dbdfe6… rp_len=212；id=23 len=6266 pts=180 md5=7ea949… rp_len=283。两场 md5 与本地完全一致、JSON 合法、route_points 未改动。未产出需交付的成品文件。

## 2026-11-24 13:18 (GMT+8)
- 查询 rides：2 场待算路活动——id=13（3 途经点，幂等重算）；id=23（4 途经点：正商·航海广场A座 → 河南中晟互联网创客大厦 → 汇泉景悦城6号院 → 藤原豆腐店(晋城店)，郑州→晋城长距离），与 11:13/12:16 两次相同。routes_input.json 原内容与查询结果一致，覆盖写入为幂等操作。
- 脚本执行成功，OSRM 正常、无兜底告警；id=13 生成 65 点、id=23 生成 180 点（达上限）。完整 routes_output.b64 共 11484 字符（CASE 批量 SQL）；本地 md5：id13=dbdfe61323c81ca08a8461a93415743d(len2253)、id23=7ea9495cce2245e0151af1682336b178(len6266)。
- 写回：沿用按 id 拆分法——临时脚本 _split_tmp.js 把 CASE SQL 拆成两条独立 `UPDATE ... WHERE id=N`，各生成短 b64（id13=3068、id23=8416 字符），写库前先 node 校验解码（decode_ok=true、md5 一致），cat 读取后分别以 sqlBase64 整串传参，两条均一次成功（返回 []）。
- 【小坑】临时脚本回读校验首版误用 `Buffer.from(x,'utf8')` 导致 decode_ok=false，改为 `'base64'` 后正常；b64 文件本身无误。历史偶发的 base64 转义坑本次未复现。
- 验证（加强版）：id=13 len=2253 pts=65 md5=dbdfe6… rp_len=212；id=23 len=6266 pts=180 md5=7ea949… rp_len=283。两场 md5 与本地完全一致、JSON 合法、route_points 未改动。临时文件 _split_tmp.js/_b64_13.txt/_b64_23.txt 用后已删除。未产出需交付的成品文件。

## 2026-11-24 14:30 (GMT+8)
- 查询 rides：2 场待算路活动——id=13（3 途经点，幂等重算）、id=23（4 途经点：郑州→晋城长距离），与 11:13/12:16/13:18 三次相同。routes_input.json 原内容与查询结果一致，覆盖写入为幂等操作。
- 脚本执行成功，OSRM 正常、无兜底告警；id=13 生成 65 点、id=23 生成 180 点（达上限）。本地 md5：id13=dbdfe61323c81ca08a8461a93415743d(len2253)、id23=7ea9495cce2245e0151af1682336b178(len6266)。
- 写回：沿用按 id 拆分法——临时 _split_tmp.js 从 CASE SQL 提取两条独立 UPDATE，各生成短 b64（id13=3060、id23=8412 字符），node 校验 decode_ok=true、md5 一致，cat 读取后分别以 sqlBase64 整串传参，两条均一次成功（返回 []）。
- 验证（加强版 + 指定标准 SQL）：id=13 len=2253 pts=65 md5=dbdfe6… rp_len=212；id=23 len=6266 pts=180 md5=7ea949… rp_len=283。两场 md5 与本地完全一致、JSON 合法、route_points 未改动；标准 SQL 返回 [{id:13,len:2253},{id:23,len:6266}]。临时文件用后已删除，未产出需交付的成品文件。
