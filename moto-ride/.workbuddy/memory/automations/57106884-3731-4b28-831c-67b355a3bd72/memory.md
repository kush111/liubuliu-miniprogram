# 自动结束超时活动任务执行记录

## 2026-11-23 11:05 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL base64。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无同时满足 status=active、delay_count=0、depart_at 超过 1 小时的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：rides 中历史系统结束记录仅 id=13「1234」（非本次产生），对应 departed 记录存在（1 人 absent）。
- 结论：本次无超时活动，跳过。

## 2026-11-23 12:09 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL base64。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无同时满足 status=active、delay_count=0、depart_at 超过 1 小时的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：rides 中系统结束记录仍仅 id=13「1234」（历史记录，非本次产生）。
- 结论：本次无超时活动，跳过。

## 2026-11-23 13:12 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL base64。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无满足 status=active、delay_count=0、depart_at 超过 1 小时的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：rides 中系统结束记录仍仅 id=13「1234」（历史记录，非本次产生），对应 departed 记录存在（1 人 absent）。
- 结论：本次无超时活动，跳过。

## 2026-11-23 14:22 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL base64。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无满足 status=active、delay_count=0、depart_at 超过 1 小时的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：rides 中系统结束记录为 id=15「小龙池222」与 id=13「1234」，两条均有对应 departed 记录（均非本次产生；id=15 为本次执行前已存在的记录）。
- 结论：本次无超时活动，跳过。

## 2026-11-23 15:23 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL base64。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无满足 status=active、delay_count=0、depart_at 超过 1 小时的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：系统结束记录仍为 id=15「小龙池222」与 id=13「1234」，对应 departed 记录均存在（历史记录，非本次产生）。
- 结论：本次无超时活动，跳过。

## 2026-11-23 16:24 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL base64。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无满足 status=active、delay_count=0、depart_at 超过 1 小时的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：系统结束记录仍为 id=15「小龙池222」与 id=13「1234」（历史记录，非本次产生）。
- 结论：本次无超时活动，跳过。

## 2026-11-23 17:55 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL base64。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无满足 status=active、delay_count=0、depart_at 超过 1 小时的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：系统结束记录仍为 id=15「小龙池222」与 id=13「1234」（历史记录，非本次产生），两条对应 departed 记录均存在（id=15 为 attended，id=13 为 absent）。
- 结论：本次无超时活动，跳过。

## 2026-11-24 09:15 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL base64。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无满足 status=active、delay_count=0、depart_at 超过 1 小时的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：rides 中系统结束记录为 id=17「小龙池666」、id=15「小龙池222」、id=13「1234」（均为历史记录，非本次产生），三条对应 departed 记录均存在。
- 结论：本次无超时活动，跳过。

## 2026-11-24 10:32 (PRC) — 新口径首次生效
- 脚本已按新规则实现：status=active 且 depart_at<now()，不再排除 delay_count>0；arrived→attended 其余 absent。
- 预检查命中 1 条：id=16「小龙池223」，depart_at=2026-11-23 16:30，delay_count=1（点过延迟，按新时间一到即结算）。
- 依次执行 settleSqlB64（结算写 departed）、endSqlB64（标记 ended），顺序正确。
- 验证：rides 中 id=16 已 status=ended / ended_by_name=系统自动；departed 中 id=16 记录存在，attended=1（世豪SiuytApxker）、absent=1（鼠标）。
- 结论：本次命中并结束 1 场（id=16 小龙池223），结算 1 参加 / 1 违约。

## 2026-11-24 11:33 (PRC)
- 运行脚本成功；预检查命中 1 条：id=23「豆腐店」（depart_at=2026-11-24 11:00，delay_count=0）。
- settleSql 首次调用因手工转录 base64 出错报 42601（无写入），改用脚本生成的明文 SQL 重新执行成功；随后 endSql 执行成功，顺序正确。
- 验证：id=23 status=ended / ended_by_name=系统自动；departed 中 id=23 记录存在，attended=0、absent=1（世豪SiuytApxker）。
- 复查预检查为空，无遗留超时 active 活动。
- 结论：本次命中并结束 1 场（id=23 豆腐店），结算 0 参加 / 1 违约。

## 2026-11-24 12:35 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL（直接取 JSON 中 base64，未手工转录）。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无 status=active 且 depart_at < now() 的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：rides 中系统结束记录为 id=23、17、16、15、13（均历史记录），5 条对应 departed 记录均存在。
- 结论：本次无超时活动，跳过。

## 2026-11-24 13:36 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL（直接取 JSON 中 base64，未手工转录）。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无 status=active 且 depart_at < now() 的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：rides 中系统结束记录仍为 id=23、17、16、15、13（均历史记录），5 条对应 departed 记录均存在。
- 结论：本次无超时活动，跳过。

## 2026-11-24 14:45 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL（直接取 JSON 中 base64，未手工转录）。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无 status=active 且 depart_at < now() 的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：rides 中系统结束记录仍为 id=23、17、16、15、13（均历史记录），5 条对应 departed 记录均存在。
- 结论：本次无超时活动，跳过。

## 2026-11-24 15:46 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL（直接取 JSON 中 base64，未手工转录）。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无 status=active 且 depart_at < now() 的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：rides 中系统结束记录仍为 id=23、17、16、15、13（均历史记录），5 条对应 departed 记录均存在。
- 结论：本次无超时活动，跳过。

## 2026-11-25 11:31 (PRC)
- 运行脚本成功；预检查命中 1 条：id=26「青龙峡跑山」（depart_at=2026-11-25 11:00，delay_count=0）。
- 依次执行 settleSqlB64（结算写 departed）、endSqlB64（标记 ended），顺序正确。
- 验证：id=26 status=ended / ended_by=system / ended_by_name=系统自动 / ended_at=2026-11-25T11:31:12+08:00；departed 中 id=26 记录存在，attended=1（世豪SiuytApxker）、absent=0。
- 复查预检查为空，无遗留超时 active 活动。
- 结论：本次命中并结束 1 场（id=26 青龙峡跑山），结算 1 参加 / 0 违约。

## 2026-11-25 12:31 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL base64（直接取 JSON 字段，未手工转录）。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无 status=active 且 depart_at < now() 的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：rides 中 ended_by='system' 的记录为 id=26、24、23、17、16、15、13（均历史记录）；7 条对应 departed 记录均存在。复查预检查仍为空。
- 结论：本次无超时活动，跳过。

## 2026-11-25 13:33 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL base64（直接取 JSON 字段，未手工转录）。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无 status=active 且 depart_at < now() 的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：rides 中 ended_by='system' 的记录仍为 id=26、24、23、17、16、15、13（均历史记录）；7 条对应 departed 记录均存在。
- 结论：本次无超时活动，跳过。

## 2026-11-25 14:39 (PRC)
- 运行 `node scripts/auto-end-rides.js` 成功，生成三段 SQL base64（直接取 JSON 字段，未手工转录）。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无 status=active 且 depart_at < now() 的活动。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：rides 中 ended_by='system' 的记录仍为 id=26、24、23、17、16、15、13（均历史记录）；7 条对应 departed 记录均存在。
- 结论：本次无超时活动，跳过。

## 2026-11-25 15:41 (PRC)
- 运行脚本成功，生成三段 SQL base64（直接取 JSON 字段，未手工转录）。
- 预检查（mode=read, preCheckSqlB64）返回 `[]`：无 status=active 且 depart_at < now() 的活动；执行后复查仍为空。
- 因无命中，跳过结算与结束两步写库；未修改任何业务数据。
- 只读验证：rides 中 ended_by='system' 的记录仍为 id=26、24、23、17、16、15、13（均历史记录）；7 条对应 departed 记录均存在。
- 结论：本次无超时活动，跳过。
