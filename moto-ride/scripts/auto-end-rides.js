// 超时活动自动结束 + 履约结算脚本（服务端运行，不在小程序内执行）
//
// 规则：活动仍在招募/进行中(status='active')、发起人从未点过延迟出发(delay_count=0)、
//       且集合/出发时间(depart_at)已过去超过 1 小时 —— 视为自动结束。
// 结算：按每位报名者当前签到状态判定 —— 只有 arrived(已到) 算 attended(参加)，
//       其余(in-the-way 在途 / delayed 晚到 / absent 无法到达 / 空 未到)一律 absent(违约)，
//       与发起人手动点「出发」的结算口径完全一致。
//
// 真·自动：由 automation「溜车-超时活动自动结束结算」每小时执行一次。
// 小程序无后台运行能力，故放在服务端；数据库会话时区为 PRC(北京)，depart_at 为本地时间串。
//
// 输出（写到 auto_end_output.json）：
//   - targetIds    : 本次判定为超时待结束的活动 id 列表
//   - settleSqlB64 : 结算 INSERT SQL 的 base64（幂等：departed 已有该 ride 则跳过）
//   - endSqlB64    : 标记结束 UPDATE SQL 的 base64（只更新仍 active 的超时活动）
// 执行顺序：先 settleSql（写 departed），再 endSql（改 status=ended）。
// 两段 SQL 都带 NOT EXISTS / WHERE 条件，重复执行安全。
//
// 用法：node scripts/auto-end-rides.js
//   （脚本本身只生成 SQL，写库由自动化调云端 db_exec_sql 完成，与天气/算路任务同模式。）

const fs = require('fs');
const path = require('path');

// 判定基准：depart_at 超过 now() 多少分钟算超时。用户口径 = 1 小时。
const OVERDUE_MINUTES = 60;

// 结算 SQL：
//  - targets：符合"active + 未延迟 + 超时1h"的活动
//  - joiners：每场活动的报名名单（含发起人，发布时已自动写入）
//  - outcomes：把每个报名者按 checkins.status 映射成 attended/absent，聚合成 jsonb
//  - 幂等：departed 已存在该 ride_id 则整场跳过（避免重复结算覆盖）
const settleSQL = `
WITH targets AS (
    SELECT id, title, ride_date
    FROM rides
    WHERE status = 'active'
      AND COALESCE(delay_count, 0) = 0
      AND depart_at <> ''
      AND depart_at::timestamp < now() - interval '${OVERDUE_MINUTES} minutes'
),
per_user AS (
    SELECT
        t.id AS ride_id,
        t.title AS ride_title,
        t.ride_date,
        j.owner_id AS user_id,
        COALESCE(NULLIF(j.user_name, ''), '摩友') AS user_name,
        CASE WHEN c.status = 'arrived' THEN 'attended' ELSE 'absent' END AS outcome
    FROM targets t
    JOIN ride_joiners j ON j.ride_id::text = t.id::text
    LEFT JOIN checkins c
        ON c.ride_id::text = j.ride_id::text
       AND c.target_user_id = j.owner_id
),
agg AS (
    SELECT
        ride_id,
        MAX(ride_title) AS ride_title,
        MAX(ride_date) AS ride_date,
        jsonb_object_agg(
            user_id,
            jsonb_build_object('status', outcome, 'name', user_name)
        ) AS outcomes
    FROM per_user
    GROUP BY ride_id
)
INSERT INTO departed (ride_id, ride_title, ride_date, outcomes)
SELECT a.ride_id::text, a.ride_title, a.ride_date, a.outcomes
FROM agg a
WHERE NOT EXISTS (SELECT 1 FROM departed d WHERE d.ride_id::text = a.ride_id::text);
`;

// 标记结束 SQL：只把仍 active 的超时活动改为 ended，写系统结束人/时间。
// 放在结算之后执行；即使某场因故未成功结算，也会先结束再等下次幂等补结算。
const endSQL = `
UPDATE rides
SET status = 'ended',
    ended_at = to_char(now() AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD"T"HH24:MI:SS"+08:00"'),
    ended_by = 'system',
    ended_by_name = '系统自动'
WHERE status = 'active'
  AND COALESCE(delay_count, 0) = 0
  AND depart_at <> ''
  AND depart_at::timestamp < now() - interval '${OVERDUE_MINUTES} minutes';
`;

function b64(sql) {
    return Buffer.from(sql, 'utf8').toString('base64');
}

// 查询本次命中的活动（供自动化记录/核对；真正判定以 SQL 条件为准）。
const preCheckSQL = `
SELECT id, title, depart_at, delay_count
FROM rides
WHERE status = 'active'
  AND COALESCE(delay_count, 0) = 0
  AND depart_at <> ''
  AND depart_at::timestamp < now() - interval '${OVERDUE_MINUTES} minutes'
ORDER BY id;
`;

const output = {
    rule: 'status=active AND delay_count=0 AND depart_at 超过 now() 1 小时',
    overdueMinutes: OVERDUE_MINUTES,
    preCheckSqlB64: b64(preCheckSQL),
    settleSqlB64: b64(settleSQL),
    endSqlB64: b64(endSQL),
    settleSql: settleSQL.trim(),
    endSql: endSQL.trim(),
    preCheckSql: preCheckSQL.trim(),
};

const outDir = path.join(__dirname);
const outFile = path.join(outDir, 'auto_end_output.json');
fs.writeFileSync(outFile, JSON.stringify(output, null, 2), 'utf8');
console.log('已生成 ' + outFile);
console.log('结算 SQL base64 长度:', output.settleSqlB64.length);
console.log('结束 SQL base64 长度:', output.endSqlB64.length);
