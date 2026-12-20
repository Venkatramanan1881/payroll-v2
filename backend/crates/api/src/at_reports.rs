//! Attendance reports RP1–RP7 and the dashboard DB1 (API_CONTRACTS Package 2 §11, US-AT-43–44).
//! Each report is a column list plus rows, so the screen (JSON) and the export (RP8, Package 1 P3) share one
//! query. Rows follow the caller's employee-view scope like every Package 1 report.

use crate::ctx::Ctx;
use crate::employees::{bad_param, em_settings, push_from, push_scope, query_pairs, today, Access};
use crate::error::ApiResult;
use axum::extract::RawQuery;
use axum::Json;
use chrono::{Duration, NaiveDate};
use serde_json::{json, Value};
use shared::AppError;
use sqlx::{Postgres, QueryBuilder};
use uuid::Uuid;

pub(crate) const CODES: [&str; 10] = ["r1", "r2", "r3", "r4", "r5", "branch_days", "absentees", "r13", "r23", "r26"];

/// The permission a report needs. BRD R10 (days by branch) is `branch_days` here because Package 1 already uses
/// r10 for headcount; it reads the same day results as R1. R13 is the payroll input (US-AT-40).
/// `absentees` (absent and irregular days) is a filtered view of R1's day results, so it shares R1's permission.
fn permission(code: &str) -> String {
    match code {
        "branch_days" | "absentees" => "report.r1".into(),
        "r13" => "attendance.payroll_input.export".into(),
        c => format!("report.{c}"),
    }
}
// shortcut: no paging on screen reports; capped here, large ones go through exports.
const MAX_ROWS: i64 = 50_000;

const EMP: &str = "'employee_code', e.employee_code, 'full_name', e.full_name";
const BRANCH: &str = "(SELECT b.short_code FROM app.branches b WHERE b.id = d.branch_id)";
/// A day's punch time as HH:MM in its branch's zone (BR-11).
fn local(col: &str) -> String {
    format!("to_char({col} AT TIME ZONE coalesce((SELECT b.time_zone FROM app.branches b WHERE b.id = d.branch_id), 'Asia/Kolkata'), 'HH24:MI')")
}

pub(crate) struct Report {
    pub columns: Vec<String>,
    pub rows: Vec<Value>,
}

struct Params {
    from: NaiveDate,
    to: NaiveDate,
    branch: Option<Uuid>,
    department: Option<Uuid>,
    group: Option<Uuid>,
    employee: Option<Uuid>,
}

/// `from`/`to` (default the last 7 days, at most 62) or `date` for one day, `branch_id`, and the employee filters
/// `department_id`, `payroll_group_id`, `employee_id` (§14: every report filters by these).
fn params(pairs: &[(String, String)]) -> ApiResult<Params> {
    let (mut from, mut to, mut branch, mut department, mut group, mut employee) = (None, None, None, None, None, None);
    let date = |v: &str, n: &str| v.parse::<NaiveDate>().map_err(|_| bad_param(n, "Use YYYY-MM-DD"));
    let id = |v: &str, n: &str| v.parse::<Uuid>().map(Some).map_err(|_| bad_param(n, "Not an id"));
    for (k, v) in pairs {
        match k.as_str() {
            "from" => from = Some(date(v, "from")?),
            "to" => to = Some(date(v, "to")?),
            "date" => (from, to) = (Some(date(v, "date")?), Some(date(v, "date")?)),
            "branch_id" => branch = id(v, "branch_id")?,
            "department_id" => department = id(v, "department_id")?,
            "payroll_group_id" => group = id(v, "payroll_group_id")?,
            "employee_id" => employee = id(v, "employee_id")?,
            _ => return Err(AppError::unprocessable("unknown_field", "Unknown query parameter", format!("`{k}` is not supported")).into()),
        }
    }
    let to = to.unwrap_or_else(today);
    let from = from.unwrap_or(to - Duration::days(6));
    if to < from || (to - from).num_days() >= 62 {
        return Err(AppError::unprocessable("range_too_long", "Range not valid", "to must be on or after from, at most 62 days").into());
    }
    Ok(Params { from, to, branch, department, group, employee })
}

/// `SELECT {select}` over employees `e` (job `jv`) in the caller's view scope and `p`'s employee filters, joined by
/// `join`, then `tail`.
// shortcut: department and payroll group are the employee's as of today, not as of each day in the range;
// filter per day when moves inside a report range matter.
async fn scoped(ctx: &mut Ctx, p: &Params, select: &str, join: impl FnOnce(&mut QueryBuilder<'static, Postgres>), tail: &str) -> ApiResult<Vec<Value>> {
    let scope = ctx.scope("employee.view")?;
    let as_of = today();
    let em = em_settings(&mut ctx.tx, as_of).await?;
    let mut qb = QueryBuilder::new(format!("SELECT {select}"));
    push_from(&mut qb, as_of);
    join(&mut qb);
    qb.push(" WHERE (");
    push_scope(&mut qb, &scope, Access::View, ctx.employee_id, em.hr_allowed_branch_access, as_of);
    qb.push(")");
    for (col, v) in [("jv.department_id", p.department), ("jv.payroll_group_id", p.group), ("e.id", p.employee)] {
        if let Some(v) = v {
            qb.push(format!(" AND {col} = ")).push_bind(v);
        }
    }
    qb.push(format!(" {tail} LIMIT {MAX_ROWS}"));
    sqlx::query(crate::reports::REPORT_TIMEOUT).execute(&mut *ctx.tx).await?;
    Ok(qb.build_query_scalar().fetch_all(&mut *ctx.tx).await?)
}

/// Current day results in the range (and branch) as `d`.
fn days_join(p: &Params) -> impl FnOnce(&mut QueryBuilder<'static, Postgres>) + '_ {
    move |qb| {
        qb.push(" JOIN app.day_results d ON d.employee_id = e.id AND d.is_current AND d.work_date BETWEEN ").push_bind(p.from).push(" AND ").push_bind(p.to);
        if let Some(b) = p.branch {
            qb.push(" AND d.branch_id = ").push_bind(b);
        }
    }
}

fn cols(c: &[&str]) -> Vec<String> {
    c.iter().map(|s| s.to_string()).collect()
}

/// The report's rows. Checks the report's own permission.
pub(crate) async fn build(ctx: &mut Ctx, code: &str, pairs: &[(String, String)]) -> ApiResult<Report> {
    ctx.scope(&permission(code))?;
    let p = params(pairs)?;
    Ok(match code {
        // r1 daily attendance.
        "r1" => Report {
            columns: cols(&["work_date", "employee_code", "full_name", "branch", "shift", "shift_start", "shift_end", "status", "first_in", "last_out", "net_minutes", "late_minutes", "early_minutes", "flags"]),
            rows: scoped(
                ctx,
                &p,
                // Not columns, for the web report: employee_id opens the day's attendance log; the rest build the
                // daily attendance list (as on the daily review), on each day's saved review or else its suggested outcome.
                &format!("jsonb_build_object('work_date', d.work_date, 'employee_id', e.id, {EMP}, 'branch', {BRANCH}, 'shift', d.detail->'shift'->>'code',
                    'shift_start', d.detail->'shift'->>'start', 'shift_end', d.detail->'shift'->>'end', 'status', d.status,
                    'first_in', {fi}, 'last_out', {lo}, 'net_minutes', d.net_minutes, 'late_minutes', d.late_minutes,
                    'early_minutes', d.early_minutes, 'flags', array_to_string(d.flags, ', '),
                    'branch_id', d.branch_id, 'branch_name', (SELECT b.name FROM app.branches b WHERE b.id = d.branch_id),
                    'department', (SELECT dp.name FROM app.departments dp WHERE dp.id = jv.department_id),
                    'kind', {kind}, 'late_mark', d.late_mark, 'early_mark', d.early_mark, 'flag_list', to_jsonb(d.flags),
                    'outcome', coalesce((SELECT x.outcome FROM app.day_reviews x WHERE x.employee_id = d.employee_id AND x.work_date = d.work_date
                        AND x.superseded_at IS NULL), {suggested}))",
                    fi = local("d.first_in"), lo = local("d.last_out"), kind = crate::review::KIND, suggested = crate::review::SUGGESTED),
                days_join(&p),
                "ORDER BY d.work_date, e.employee_code",
            )
            .await?,
        },
        // r2 register: one row per employee, one column per date holding the status code.
        "r2" => {
            let dates: Vec<String> = (0..=(p.to - p.from).num_days()).map(|i| (p.from + Duration::days(i)).to_string()).collect();
            let mut columns = cols(&["employee_code", "full_name"]);
            columns.extend(dates);
            let rows = scoped(
                ctx,
                &p,
                &format!("jsonb_build_object({EMP}) || jsonb_object_agg(d.work_date::text, CASE d.status WHEN 'present' THEN 'P' WHEN 'half_day' THEN 'HD'
                    WHEN 'absent' THEN 'A' WHEN 'absent_pending' THEN 'A?' WHEN 'weekly_off' THEN 'WO' WHEN 'holiday' THEN 'H'
                    WHEN 'holiday_unpaid' THEN 'HU' WHEN 'leave' THEN 'L' ELSE 'LL' END)"),
                days_join(&p),
                "GROUP BY e.id, e.employee_code, e.full_name ORDER BY e.employee_code",
            )
            .await?;
            Report { columns, rows }
        }
        // r3 late and early.
        // shortcut: penalties are the day deductions; period-end penalties join when periods (S9) are built.
        "r3" => Report {
            columns: cols(&["employee_code", "full_name", "late_marks", "late_minutes", "early_marks", "early_minutes", "deduction_days"]),
            rows: scoped(
                ctx,
                &p,
                &format!("jsonb_build_object({EMP}, 'late_marks', count(*) FILTER (WHERE d.late_mark), 'late_minutes', sum(d.late_minutes),
                    'early_marks', count(*) FILTER (WHERE d.early_mark), 'early_minutes', sum(d.early_minutes), 'deduction_days', sum(d.deduction_days))"),
                days_join(&p),
                "AND (d.late_minutes > 0 OR d.early_minutes > 0) GROUP BY e.id, e.employee_code, e.full_name ORDER BY e.employee_code",
            )
            .await?,
        },
        // r4 missed punches, with the regularisations raised for that date.
        "r4" => Report {
            columns: cols(&["work_date", "employee_code", "full_name", "branch", "status", "first_in", "last_out", "reviewed", "regularisations"]),
            rows: scoped(
                ctx,
                &p,
                &format!("jsonb_build_object('work_date', d.work_date, {EMP}, 'branch', {BRANCH}, 'status', d.status, 'first_in', {fi},
                    'last_out', {lo}, 'reviewed', EXISTS (SELECT 1 FROM app.day_reviews x WHERE x.employee_id = d.employee_id AND x.work_date = d.work_date AND x.superseded_at IS NULL),
                    'regularisations', (SELECT string_agg(q.kind || ': ' || q.state, ', ' ORDER BY q.created_at) FROM app.regularisation_requests q
                                        WHERE q.employee_id = e.id AND q.work_date = d.work_date))", fi = local("d.first_in"), lo = local("d.last_out")),
                days_join(&p),
                "AND 'missed_punch' = ANY (d.flags) ORDER BY d.work_date, e.employee_code",
            )
            .await?,
        },
        // r5 exceptions: flagged punches with their review.
        // shortcut: device status joins with devices (S4, on hold).
        "r5" => Report {
            columns: cols(&["punched_at", "employee_code", "full_name", "source", "direction", "flags", "fence_distance_m", "review"]),
            rows: scoped(
                ctx,
                &p,
                &format!("jsonb_build_object('punched_at', to_char(p.punched_at AT TIME ZONE coalesce((SELECT b.time_zone FROM app.branches b
                    WHERE b.id = coalesce(p.branch_id, jv.master_branch_id)), 'Asia/Kolkata'), 'YYYY-MM-DD HH24:MI'), {EMP}, 'source', p.source, 'direction', p.direction,
                    'flags', array_to_string(p.flags, ', '), 'fence_distance_m', p.fence_distance_m,
                    'review', (SELECT r.state FROM app.punch_reviews r WHERE r.punch_id = p.id))"),
                |qb| {
                    qb.push(" JOIN app.raw_punches p ON p.employee_id = e.id AND p.flags <> '{}' AND p.punched_at >= ")
                        .push_bind(p.from)
                        .push("::date - interval '1 day' AND p.punched_at < ")
                        .push_bind(p.to)
                        .push("::date + interval '2 days'");
                    if let Some(b) = p.branch {
                        qb.push(" AND p.branch_id = ").push_bind(b);
                    }
                },
                "ORDER BY p.punched_at, e.employee_code",
            )
            .await?,
        },
        // R10 days worked by branch: each day's worked minutes as costed per branch (E17), and its day value
        // (present 1, half day 0.5) shared out in the same proportion.
        "branch_days" => Report {
            columns: cols(&["branch", "employee_code", "full_name", "days_worked", "worked_minutes"]),
            rows: scoped(
                ctx,
                &p,
                &format!("jsonb_build_object('branch', (SELECT b.short_code FROM app.branches b WHERE b.id = c.branch_id), {EMP},
                    'days_worked', round(sum(c.minutes::numeric / c.total * CASE d.status WHEN 'present' THEN 1 WHEN 'half_day' THEN 0.5 ELSE 0 END), 2),
                    'worked_minutes', sum(c.minutes))"),
                |qb| {
                    qb.push(" JOIN app.day_results d ON d.employee_id = e.id AND d.is_current AND d.work_date BETWEEN ").push_bind(p.from).push(" AND ").push_bind(p.to);
                    qb.push(
                        " JOIN LATERAL (SELECT (x->>'branch_id')::uuid AS branch_id, (x->>'minutes')::int AS minutes,
                            sum((x->>'minutes')::int) OVER () AS total FROM jsonb_array_elements(d.detail->'costed_branches') x) c ON c.total > 0",
                    );
                    if let Some(b) = p.branch {
                        qb.push(" AND c.branch_id = ").push_bind(b);
                    }
                },
                "GROUP BY c.branch_id, e.id, e.employee_code, e.full_name ORDER BY (SELECT b.short_code FROM app.branches b WHERE b.id = c.branch_id), e.employee_code",
            )
            .await?,
        },
        // Absentees and irregular attendance: days that need a look, absent first. `issues` names every reason
        // in plain words; `absent_streak` counts absences in a row up to the date (weekly offs and holidays don't
        // break it, a worked day does).
        "absentees" => Report {
            // What needs a look (issues, streak) comes right after the name, so it's visible without scrolling.
            columns: cols(&["work_date", "category", "employee_code", "full_name", "issues", "absent_streak", "branch", "department", "shift",
                "shift_start", "shift_end", "first_in", "last_out", "net_minutes", "late_minutes", "early_minutes", "status"]),
            rows: scoped(
                ctx,
                &p,
                &format!("jsonb_build_object('work_date', d.work_date, 'employee_id', e.id, {EMP}, 'branch', b.short_code,
                    'category', CASE WHEN d.status IN ('absent', 'absent_pending') THEN 'absent' ELSE 'irregular' END,
                    'department', dp.name,
                    'shift', d.detail->'shift'->>'code', 'shift_start', d.detail->'shift'->>'start', 'shift_end', d.detail->'shift'->>'end',
                    'status', d.status, 'first_in', {fi}, 'last_out', {lo}, 'net_minutes', d.net_minutes,
                    'late_minutes', d.late_minutes, 'early_minutes', d.early_minutes,
                    'absent_streak', s.streak,
                    'issues', array_to_string(array_remove(ARRAY[
                        CASE d.status WHEN 'absent' THEN 'Absent' WHEN 'absent_pending' THEN 'Absent (day still open)' WHEN 'half_day' THEN 'Half day' END,
                        CASE WHEN d.late_mark OR d.late_minutes > 0 THEN 'Late in' END,
                        CASE WHEN d.early_mark OR d.early_minutes > 0 THEN 'Left early' END,
                        CASE WHEN 'missed_punch' = ANY (d.flags) THEN 'Missed punch' END,
                        CASE WHEN {unpaid} > 0 AND d.status NOT IN ('absent', 'absent_pending') THEN 'Unpaid time' END,
                        CASE WHEN 'shift_not_detected' = ANY (d.flags) THEN 'Shift not detected' END,
                        CASE WHEN 'no_roster' = ANY (d.flags) THEN 'No roster' END,
                        CASE WHEN 'flagged_punch' = ANY (d.flags) THEN 'Flagged punch' END,
                        CASE WHEN 'permission_suggested' = ANY (d.flags) THEN 'Permission suggested' END], NULL), ', '))",
                    fi = "to_char(d.first_in AT TIME ZONE coalesce(b.time_zone, 'Asia/Kolkata'), 'HH24:MI')", lo = "to_char(d.last_out AT TIME ZONE coalesce(b.time_zone, 'Asia/Kolkata'), 'HH24:MI')", unpaid = "coalesce((d.detail->>'deduct_minutes')::int, 0)"),
                |qb| {
                    days_join(&p)(qb);
                    // Branch and department once per row, and every absent streak in one pass over the range plus
                    // the 90 days before it (a per-row lookup re-read each employee's history: ~10x slower).
                    // `worked` counts worked days so far, so each run of absences after a worked day shares a value;
                    // the frame keeps to the 90 days up to the date, as before.
                    qb.push(
                        " LEFT JOIN app.branches b ON b.id = d.branch_id
                          LEFT JOIN app.departments dp ON dp.id = jv.department_id
                          LEFT JOIN (SELECT g.employee_id, g.work_date,
                              CASE WHEN g.status IN ('absent', 'absent_pending') THEN count(*) FILTER (WHERE g.status IN ('absent', 'absent_pending'))
                                OVER (PARTITION BY g.employee_id, g.worked ORDER BY g.work_date RANGE BETWEEN '89 days' PRECEDING AND CURRENT ROW) END AS streak
                            FROM (SELECT r.employee_id, r.work_date, r.status,
                                count(*) FILTER (WHERE r.status IN ('present', 'half_day', 'long_leave')) OVER (PARTITION BY r.employee_id ORDER BY r.work_date) AS worked
                              FROM app.day_results r WHERE r.is_current AND r.work_date BETWEEN ",
                    )
                    .push_bind(p.from - Duration::days(90))
                    .push(" AND ")
                    .push_bind(p.to)
                    .push(") g) s ON s.employee_id = d.employee_id AND s.work_date = d.work_date");
                },
                "AND (d.status IN ('absent', 'absent_pending', 'half_day') OR d.late_mark OR d.early_mark OR d.late_minutes > 0 OR d.early_minutes > 0
                      OR d.flags && ARRAY['missed_punch', 'shift_not_detected', 'no_roster', 'flagged_punch', 'permission_suggested']
                      OR coalesce((d.detail->>'deduct_minutes')::int, 0) > 0)
                 ORDER BY d.work_date, (d.status IN ('absent', 'absent_pending')) DESC, b.short_code, e.employee_code",
            )
            .await?,
        },
        // R13 payroll input summary (US-AT-40): per employee for the range.
        // shortcut: provisional over any range; built from a locked period with period-end penalties once S9 is
        // built, and deduction reasons come with it.
        "r13" => Report {
            columns: cols(&["employee_code", "full_name", "payable_days", "present_days", "half_days", "absent_days", "weekly_offs", "holidays",
                "deduction_days", "late_marks", "late_minutes", "early_marks", "early_minutes", "unpaid_minutes", "unpaid_hours", "unpaid_days",
                "adjustments", "days_by_branch"]),
            rows: scoped(
                ctx,
                &p,
                &format!("jsonb_build_object({EMP},
                    'payable_days', sum(CASE d.status WHEN 'present' THEN 1 WHEN 'half_day' THEN 0.5 WHEN 'weekly_off' THEN 1 WHEN 'holiday' THEN 1 ELSE 0 END),
                    'present_days', count(*) FILTER (WHERE d.status = 'present'), 'half_days', count(*) FILTER (WHERE d.status = 'half_day'),
                    'absent_days', count(*) FILTER (WHERE d.status IN ('absent', 'absent_pending')),
                    'weekly_offs', count(*) FILTER (WHERE d.status = 'weekly_off'), 'holidays', count(*) FILTER (WHERE d.status IN ('holiday', 'holiday_unpaid')),
                    'deduction_days', sum(d.deduction_days),
                    'late_marks', count(*) FILTER (WHERE d.late_mark), 'late_minutes', sum(d.late_minutes),
                    'early_marks', count(*) FILTER (WHERE d.early_mark), 'early_minutes', sum(d.early_minutes),
                    'unpaid_minutes', sum(coalesce((d.detail->>'deduct_minutes')::int, 0)),
                    'unpaid_hours', round(sum(coalesce((d.detail->>'deduct_minutes')::int, 0)) / 60.0, 2),
                    'unpaid_days', round(sum(coalesce((d.detail->>'deduct_minutes')::int, 0)::numeric / coalesce(sv.required_minutes, 480)), 2),
                    'adjustments', (SELECT count(*) FROM app.adjustments a WHERE a.employee_id = e.id AND a.original_date BETWEEN {from} AND {to}),
                    'days_by_branch', (SELECT string_agg(b.short_code || ' ' || n, ', ' ORDER BY b.short_code) FROM (
                        SELECT x.branch_id, count(*) AS n FROM app.day_results x WHERE x.employee_id = e.id AND x.is_current
                          AND x.work_date BETWEEN {from} AND {to} AND x.status IN ('present', 'half_day') GROUP BY x.branch_id) g
                        JOIN app.branches b ON b.id = g.branch_id))",
                    from = format!("DATE '{}'", p.from), to = format!("DATE '{}'", p.to)),
                |qb| {
                    days_join(&p)(qb);
                    qb.push(" LEFT JOIN app.shift_versions sv ON sv.id = d.shift_version_id");
                },
                "GROUP BY e.id, e.employee_code, e.full_name ORDER BY e.employee_code",
            )
            .await?,
        },
        // r23 adjustments: HR corrections (day overrides) and automatic adjustments, one `type` column apart.
        "r23" => {
            let mut rows = scoped(
                ctx,
                &p,
                &format!("jsonb_build_object('type', 'hr_correction', 'date', o.work_date, {EMP}, 'kind', coalesce(o.status::text, 'fields'),
                    'detail', jsonb_build_object('net_minutes', o.net_minutes) || o.fields, 'reason', o.reason, 'created_at', o.created_at, 'voided', o.voided_at IS NOT NULL)"),
                |qb| {
                    qb.push(" JOIN app.day_overrides o ON o.employee_id = e.id AND o.work_date BETWEEN ").push_bind(p.from).push(" AND ").push_bind(p.to);
                },
                "ORDER BY o.work_date, e.employee_code",
            )
            .await?;
            rows.extend(
                scoped(
                    ctx,
                    &p,
                    &format!("jsonb_build_object('type', 'automatic', 'date', a.original_date, {EMP}, 'kind', a.kind,
                        'detail', jsonb_build_object('days_delta', a.days_delta, 'minutes_delta', a.minutes_delta), 'reason', a.reason, 'created_at', a.created_at, 'voided', false)"),
                    |qb| {
                        qb.push(" JOIN app.adjustments a ON a.employee_id = e.id AND a.created_at::date BETWEEN ").push_bind(p.from).push(" AND ").push_bind(p.to);
                    },
                    "ORDER BY a.created_at, e.employee_code",
                )
                .await?,
            );
            Report { columns: cols(&["type", "date", "employee_code", "full_name", "kind", "detail", "reason", "created_at", "voided"]), rows }
        }
        // r26 settings history (policy versions) and assignments recorded in the range; organisation-wide.
        _ => {
            let rows: Vec<Value> = sqlx::query_scalar(
                "SELECT doc FROM (
                   SELECT v.recorded_at AS at, jsonb_build_object('record', 'policy_version', 'policy_set', s.name, 'valid_from', v.valid_from, 'valid_to', NULL,
                     'target', NULL, 'state', v.state, 'reason', v.change_reason, 'by', v.author_id, 'decided_by', v.decided_by, 'at', v.recorded_at) AS doc
                   FROM app.policy_set_versions v JOIN app.policy_sets s ON s.id = v.policy_set_id WHERE v.recorded_at::date BETWEEN $1 AND $2
                   UNION ALL
                   SELECT a.recorded_at, jsonb_build_object('record', 'assignment', 'policy_set', s.name, 'valid_from', lower(a.valid), 'valid_to', upper(a.valid) - 1,
                     'target', a.level || ':' || a.target_id, 'state', a.state, 'reason', NULL, 'by', a.recorded_by, 'decided_by', NULL, 'at', a.recorded_at)
                   FROM app.policy_assignments a JOIN app.policy_sets s ON s.id = a.policy_set_id WHERE a.recorded_at::date BETWEEN $1 AND $2
                 ) x ORDER BY at",
            )
            .bind(p.from)
            .bind(p.to)
            .fetch_all(&mut *ctx.tx)
            .await?;
            Report { columns: cols(&["record", "policy_set", "valid_from", "valid_to", "target", "state", "reason", "by", "decided_by", "at"]), rows }
        }
    })
}

/// A column's heading in the spreadsheet; register dates stay as dates.
fn heading(c: &str) -> String {
    let named = match c {
        "work_date" => "Date",
        "employee_code" => "Employee code",
        "full_name" => "Employee",
        "first_in" => "First in",
        "last_out" => "Last out",
        "net_minutes" => "Worked (min)",
        "late_minutes" => "Late (min)",
        "early_minutes" => "Early (min)",
        "deduction_days" => "Days deducted",
        "punched_at" => "Punched at",
        "fence_distance_m" => "Distance from fence (m)",
        "valid_from" => "From",
        "valid_to" => "To",
        "created_at" => "Made at",
        "category" => "Type",
        "absent_streak" => "Absent in a row (days)",
        _ => "",
    };
    if !named.is_empty() {
        return named.to_string();
    }
    let mut out = c.replace('_', " ");
    if let Some(f) = out.get_mut(0..1) {
        f.make_ascii_uppercase();
    }
    out
}

/// R2 totals per employee, as on screen: (heading, codes counted).
const REGISTER_TOTALS: [(&str, &[&str]); 4] = [("Present", &["P"]), ("Half day", &["HD"]), ("Absent", &["A", "A?"]), ("Off", &["WO", "H", "HU"])];

/// The report as spreadsheet rows, header first (RP8).
pub(crate) async fn sheet(ctx: &mut Ctx, code: &str, pairs: &[(String, String)]) -> ApiResult<Vec<Vec<String>>> {
    let mut r = build(ctx, code, pairs).await?;
    if code == "r2" {
        let dates: Vec<String> = r.columns[2..].to_vec();
        for row in &mut r.rows {
            for (h, codes) in REGISTER_TOTALS {
                let n = dates.iter().filter(|d| row[d.as_str()].as_str().is_some_and(|v| codes.contains(&v))).count();
                row[h] = json!(n);
            }
        }
        r.columns.splice(2..2, REGISTER_TOTALS.iter().map(|(h, _)| h.to_string()));
    }
    let text = |v: &Value| match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        o => o.to_string(),
    };
    let mut out = vec![r.columns.iter().map(|c| heading(c)).collect()];
    out.extend(r.rows.iter().map(|row| r.columns.iter().map(|c| text(&row[c])).collect()));
    Ok(out)
}

#[cfg(test)]
mod tests {
    #[test]
    fn headings_read_plainly() {
        assert_eq!(super::heading("net_minutes"), "Worked (min)");
        assert_eq!(super::heading("decided_by"), "Decided by");
        assert_eq!(super::heading("2026-11-01"), "2026-11-01");
    }

    /// Prints a checksum and the time of the Absentees report per organisation, to compare two versions of it
    /// on real data: REPORT_ORGS=ARUVI,MSM REPORT_FROM=2026-11-26 REPORT_TO=2026-12-18 cargo test -p api absentees_checksum -- --ignored --nocapture
    #[tokio::test]
    #[ignore = "needs DATABASE_URL"]
    async fn absentees_checksum() {
        use sha2::Digest;
        dotenvy::dotenv().ok();
        let pool = sqlx::PgPool::connect(&std::env::var("DATABASE_URL").unwrap()).await.unwrap();
        let pairs = vec![("from".to_string(), std::env::var("REPORT_FROM").unwrap()), ("to".to_string(), std::env::var("REPORT_TO").unwrap())];
        for code in std::env::var("REPORT_ORGS").unwrap().split(',') {
            let org: uuid::Uuid = sqlx::query_scalar("SELECT app.org_id_for_short_code($1)").bind(code).fetch_one(&pool).await.unwrap();
            let mut ctx = crate::ctx::Ctx::system(&pool, org).await.unwrap();
            let all = crate::ctx::Scope { org: true, ..Default::default() };
            ctx.grant("report.r1", all.clone());
            ctx.grant("employee.view", all);
            let t = std::time::Instant::now();
            let r = super::build(&mut ctx, "absentees", &pairs).await.unwrap();
            let ms = t.elapsed().as_millis();
            let sum = sha2::Sha256::digest(serde_json::to_vec(&r.rows).unwrap());
            println!("{code}: {} rows, {ms} ms, checksum {}", r.rows.len(), sum[..8].iter().map(|b| format!("{b:02x}")).collect::<String>());
        }
    }
}

async fn respond(mut ctx: Ctx, code: &str, raw: Option<String>) -> ApiResult<Json<Value>> {
    let pairs = query_pairs(raw)?;
    let r = build(&mut ctx, code, &pairs).await?;
    ctx.commit().await?;
    Ok(Json(json!({ "report": code, "columns": r.columns, "rows": r.rows })))
}

pub async fn r1(ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    respond(ctx, "r1", raw).await
}
pub async fn r2(ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    respond(ctx, "r2", raw).await
}
pub async fn r3(ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    respond(ctx, "r3", raw).await
}
pub async fn r4(ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    respond(ctx, "r4", raw).await
}
pub async fn r5(ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    respond(ctx, "r5", raw).await
}
pub async fn branch_days(ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    respond(ctx, "branch_days", raw).await
}
pub async fn absentees(ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    respond(ctx, "absentees", raw).await
}
pub async fn r13(ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    respond(ctx, "r13", raw).await
}
pub async fn r23(ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    respond(ctx, "r23", raw).await
}
pub async fn r26(ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    respond(ctx, "r26", raw).await
}

// ---------- DB1 /dashboard/attendance ----------

/// Today by branch for the caller's scope (a manager's scope is the team), pending punch reviews, devices offline.
// shortcut: not cached (TEC-04 asks 15 minutes per caller scope); `refresh` is accepted and ignored until it is.
// shortcut: on_leave is 0 until Package 3.
pub async fn dashboard(mut ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    ctx.scope("dashboard.attendance")?;
    if let Some((k, _)) = query_pairs(raw)?.iter().find(|(k, _)| k != "refresh") {
        return Err(AppError::unprocessable("unknown_field", "Unknown query parameter", format!("`{k}` is not supported")).into());
    }
    let day = today();
    let all = Params { from: day, to: day, branch: None, department: None, group: None, employee: None };
    let branches = scoped(
        &mut ctx,
        &all,
        "jsonb_build_object('branch', (SELECT jsonb_build_object('id', b.id, 'short_code', b.short_code, 'name', b.name) FROM app.branches b WHERE b.id = d.branch_id),
            'present', count(*) FILTER (WHERE d.status IN ('present', 'half_day')), 'absent', count(*) FILTER (WHERE d.status IN ('absent', 'absent_pending')),
            'late', count(*) FILTER (WHERE d.late_mark), 'on_leave', count(*) FILTER (WHERE d.status = 'leave'), 'missed_punches', count(*) FILTER (WHERE 'missed_punch' = ANY (d.flags)))",
        |qb| {
            qb.push(" JOIN app.day_results d ON d.employee_id = e.id AND d.is_current AND d.work_date = ").push_bind(day);
        },
        "GROUP BY d.branch_id ORDER BY d.branch_id",
    )
    .await?;
    // The three counts in one query: each round trip to the database costs.
    let counts = scoped(
        &mut ctx,
        &all,
        "jsonb_build_object(
            'punch_reviews', coalesce(sum((SELECT count(*) FROM app.punch_reviews r WHERE r.employee_id = e.id AND r.state = 'pending')), 0),
            'regularisations', coalesce(sum((SELECT count(*) FROM app.regularisation_requests q
                                             WHERE q.employee_id = e.id AND q.state IN ('pending', 'escalated'))), 0),
            'leave_requests', coalesce(sum((SELECT count(*) FROM app.leave_requests q WHERE q.employee_id = e.id AND q.state IN ('pending', 'escalated'))), 0),
            'offline', (SELECT count(*) FROM app.devices WHERE state = 'active' AND NOT is_online))",
        |_| {},
        "",
    )
    .await?;
    ctx.commit().await?;
    let c = counts.first().cloned().unwrap_or_default();
    Ok(Json(json!({
        "date": day,
        "branches": branches,
        "pending_approvals": { "punch_reviews": c["punch_reviews"], "regularisations": c["regularisations"], "leave_requests": c["leave_requests"] },
        "devices_offline": c["offline"],
    })))
}
