//! Two registers for the Attendance menu: every manual change to attendance (manual entries, punch overrides,
//! punch corrections and day corrections) and the permissions used in a month.

use crate::ctx::Ctx;
use crate::employees::{bad_param, em_settings, push_from, push_scope, query_pairs, today, Access};
use crate::error::ApiResult;
use axum::extract::RawQuery;
use axum::Json;
use chrono::{Datelike, Duration, NaiveDate};
use serde_json::{json, Value};
use shared::{AppError, FieldError};
use sqlx::QueryBuilder;
use uuid::Uuid;

const MANUAL: &str = "attendance.punch.manual";
const DAY_VIEW: &str = "attendance.day.view";
const KINDS: [&str; 6] = ["manual", "override", "regularisation", "outage_fill", "punch_change", "day_correction"];

/// GET /v1/attendance/manual-changes?from=&to=&branch_id=&kind= — every manual change to attendance in the
/// range (at most 62 days), newest first. kind: manual (manual attendance), override (manual attendance that
/// replaced the day's punches), regularisation, outage_fill, punch_change (a punch excluded, included, moved
/// or turned), day_correction (HR correction of a day's result).
pub async fn list(mut ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    let scope = ctx.scope(MANUAL)?;
    let (mut from, mut to, mut branch, mut kind) = (today() - Duration::days(30), today(), None, None);
    for (k, v) in query_pairs(raw)? {
        match k.as_str() {
            "from" => from = v.parse().map_err(|_| bad_param("from", "Use YYYY-MM-DD"))?,
            "to" => to = v.parse().map_err(|_| bad_param("to", "Use YYYY-MM-DD"))?,
            "branch_id" if !v.is_empty() => branch = Some(v.parse::<Uuid>().map_err(|_| bad_param("branch_id", "Not an id"))?),
            "kind" if !v.is_empty() => {
                if !KINDS.contains(&v.as_str()) {
                    return Err(bad_param("kind", "Not a kind of change").into());
                }
                kind = Some(v)
            }
            "branch_id" | "kind" => {}
            _ => return Err(AppError::unprocessable("unknown_field", "Unknown query parameter", format!("`{k}` is not supported")).into()),
        }
    }
    if to < from || (to - from).num_days() >= 62 {
        return Err(AppError::unprocessable("range_too_long", "Range not valid", "to must be on or after from, at most 62 days").into());
    }
    let as_of = today();
    let em = em_settings(&mut ctx.tx, as_of).await?;
    let (lo, hi) = (from - Duration::days(1), to + Duration::days(2));
    let mut qb = QueryBuilder::new(
        "SELECT coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'work_date', x.d, 'at', x.at, 'reason', x.reason, 'voided', x.voided,
           'detail', x.detail, 'by', (SELECT u.display_name FROM app.users u WHERE u.id = x.by),
           'employee', jsonb_build_object('id', e.id, 'employee_code', e.employee_code, 'full_name', e.full_name),
           'branch', (SELECT jsonb_build_object('id', b.id, 'short_code', b.short_code, 'name', b.name) FROM app.branches b WHERE b.id = coalesce(x.br, jv.master_branch_id)))
           ORDER BY x.at DESC), '[]')",
    );
    push_from(&mut qb, as_of);
    // Manual entries, one row per entry (a batch's in and out together).
    qb.push(
        " JOIN (SELECT (array_agg(m.id ORDER BY m.punched_at))[1] AS id, m.employee_id AS emp,
                  min((m.punched_at AT TIME ZONE b.time_zone)::date) AS d, max(m.created_at) AS at,
                  CASE min(m.origin::text) WHEN 'hr_correction' THEN 'override' WHEN 'device_failure' THEN 'manual' ELSE min(m.origin::text) END AS kind,
                  jsonb_build_object('in', min(to_char(m.punched_at AT TIME ZONE b.time_zone, 'HH24:MI')) FILTER (WHERE m.direction = 'in'),
                                     'out', max(to_char(m.punched_at AT TIME ZONE b.time_zone, 'HH24:MI')) FILTER (WHERE m.direction = 'out'),
                                     'void_reason', min(m.void_reason)) AS detail,
                  min(m.reason) AS reason, (array_agg(m.created_by))[1] AS by, bool_and(m.voided_at IS NOT NULL) AS voided, (array_agg(m.branch_id))[1] AS br
           FROM app.manual_punches m JOIN app.branches b ON b.id = m.branch_id WHERE m.punched_at >= ",
    )
    .push_bind(lo)
    .push("::date AND m.punched_at < ")
    .push_bind(hi)
    .push(
        "::date GROUP BY m.employee_id, coalesce(m.batch_id, m.regularisation_id, m.id)
         UNION ALL
         SELECT a.id, a.employee_id, coalesce(a.new_work_date, (p.punched_at AT TIME ZONE b.time_zone)::date), a.created_at, 'punch_change',
                jsonb_build_object('change', a.kind, 'origin', a.origin, 'time', to_char(p.punched_at AT TIME ZONE b.time_zone, 'HH24:MI'),
                                   'direction', p.direction, 'new_work_date', a.new_work_date, 'new_direction', a.new_direction),
                a.reason, a.created_by, false, p.branch_id
           FROM app.punch_adjudications a JOIN app.raw_punches p ON p.id = a.punch_id AND p.punched_at = a.punched_at
           LEFT JOIN app.branches b ON b.id = p.branch_id
          WHERE a.origin = 'hr' AND a.punched_at >= ",
    )
    .push_bind(lo)
    .push("::date AND a.punched_at < ")
    .push_bind(hi)
    // An override's exclusions are part of the override row.
    .push(
        "::date AND NOT EXISTS (SELECT 1 FROM app.manual_punches m WHERE m.employee_id = a.employee_id AND m.origin = 'hr_correction' AND m.created_at = a.created_at)
         UNION ALL
         SELECT o.id, o.employee_id, o.work_date, o.created_at, 'day_correction',
                jsonb_build_object('status', o.status, 'net_minutes', o.net_minutes, 'fields', o.fields, 'void_reason', o.void_reason),
                o.reason, o.created_by, o.voided_at IS NOT NULL, NULL::uuid
           FROM app.day_overrides o WHERE o.work_date BETWEEN ",
    )
    .push_bind(from)
    .push(" AND ")
    .push_bind(to)
    .push(") x ON x.emp = e.id WHERE x.d BETWEEN ")
    .push_bind(from)
    .push(" AND ")
    .push_bind(to)
    .push(" AND ");
    push_scope(&mut qb, &scope, Access::View, ctx.employee_id, em.hr_allowed_branch_access, as_of);
    if let Some(b) = branch {
        qb.push(" AND coalesce(x.br, jv.master_branch_id) = ").push_bind(b);
    }
    if let Some(k) = kind {
        qb.push(" AND x.kind = ").push_bind(k);
    }
    let items: Value = qb.build_query_scalar().fetch_one(&mut *ctx.tx).await?;
    ctx.commit().await?;
    Ok(Json(json!({ "from": from, "to": to, "items": items })))
}

/// GET /v1/attendance/permissions?month=YYYY-MM&branch_id= — the permissions used in the month (automatic,
/// or given in the daily review), one row per day, with what each employee has left.
pub async fn permissions(mut ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    let scope = ctx.scope(DAY_VIEW)?;
    let t = today();
    let (mut first, mut branch) = (NaiveDate::from_ymd_opt(t.year(), t.month(), 1).unwrap_or(t), None);
    for (k, v) in query_pairs(raw)? {
        match k.as_str() {
            "month" => first = NaiveDate::parse_from_str(&format!("{v}-01"), "%Y-%m-%d").map_err(|_| bad_param("month", "Use YYYY-MM"))?,
            "branch_id" if !v.is_empty() => branch = Some(v.parse::<Uuid>().map_err(|_| bad_param("branch_id", "Not an id"))?),
            "branch_id" => {}
            _ => return Err(AppError::unprocessable("unknown_field", "Unknown query parameter", format!("`{k}` is not supported")).into()),
        }
    }
    let last = first.checked_add_months(chrono::Months::new(1)).ok_or_else(|| AppError::validation(vec![FieldError::new("month", "invalid_value", "Not a month")]))? - Duration::days(1);
    let em = em_settings(&mut ctx.tx, t).await?;
    let mut qb = QueryBuilder::new(
        "SELECT coalesce(jsonb_agg(jsonb_build_object('employee', jsonb_build_object('id', e.id, 'employee_code', e.employee_code, 'full_name', e.full_name),
           'work_date', d.work_date, 'branch', jsonb_build_object('id', b.id, 'short_code', b.short_code, 'name', b.name),
           'permission', d.detail->'permission_used', 'late_minutes', d.late_minutes, 'early_minutes', d.early_minutes,
           'left', greatest(coalesce((d.detail->>'permissions_left')::int, 0) - 1, 0)) ORDER BY e.employee_code, d.work_date), '[]')",
    );
    push_from(&mut qb, t);
    qb.push(" JOIN app.day_results d ON d.employee_id = e.id AND d.is_current AND jsonb_typeof(d.detail->'permission_used') = 'object' AND d.work_date BETWEEN ")
        .push_bind(first)
        .push(" AND ")
        .push_bind(last)
        .push(" JOIN app.branches b ON b.id = d.branch_id WHERE ");
    push_scope(&mut qb, &scope, Access::View, ctx.employee_id, em.hr_allowed_branch_access, t);
    if let Some(b) = branch {
        qb.push(" AND d.branch_id = ").push_bind(b);
    }
    let items: Value = qb.build_query_scalar().fetch_one(&mut *ctx.tx).await?;
    ctx.commit().await?;
    Ok(Json(json!({ "month": first.format("%Y-%m").to_string(), "items": items })))
}
