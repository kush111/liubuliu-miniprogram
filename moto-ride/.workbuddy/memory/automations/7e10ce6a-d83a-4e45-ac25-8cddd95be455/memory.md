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
