//! Daily review of attendance exceptions (replaces daily finalising). The reviewer (RV-01: the reporting manager
//! or the branch manager; HR with organisation scope sees everyone) gets one day's exceptions, usually yesterday's:
//! absences, late check-ins and early check-outs, missed punches and other flags. Each comes with an outcome
//! preselected by the day calculation (uninformed leave, a permission, the late / early mark, half day, accepted)
//! and the reviewer submits them all at once. The day calculation applies the outcome; days stay open until the
//! monthly period lock before payroll.

use crate::ctx::{Ctx, Scope};
use crate::days::{EXCEPTION, REVIEW};
use crate::employees::{bad_param, push_from, query_pairs, today};
use crate::error::{parse, ApiResult, Body};
use axum::extract::RawQuery;
use axum::Json;
use chrono::{Duration, NaiveDate, NaiveTime};
use serde::Deserialize;
use serde_json::{json, Value};
use shared::{AppError, FieldError};
use sqlx::{Postgres, QueryBuilder};
use std::collections::BTreeMap;
use uuid::Uuid;

const PERM: &str = "attendance.regularisation.approve";
/// "flagged": a punch issue kept as calculated and listed as an irregular punch for follow-up.
pub(crate) const OUTCOMES: [&str; 8] = ["present", "informed_leave", "uninformed_leave", "permission", "mark", "half_day", "accepted", "flagged"];
const MAX_ITEMS: usize = 2000;

/// The kind of exception the day `d` is, and so its tab in the daily review: absent (no punch; a lone check-out
/// is a missed punch, not an absence), punch (a punch
/// issue: it comes first, as a wrong punch makes late / early unreliable), late_early, or punch for the rest
/// (short hours, unpaid minutes).
pub(crate) const KIND: &str = concat!("CASE WHEN d.first_in IS NULL AND d.last_out IS NULL AND NOT 'missed_punch' = ANY (d.flags) THEN 'absent'
    WHEN d.flags && ", punch_flags_sql!(), " THEN 'punch'
    WHEN d.late_minutes > 0 OR d.early_minutes > 0 OR d.late_mark OR d.early_mark THEN 'late_early' ELSE 'punch' END");
/// The outcome preselected for the day `d`. Late / early is a permission or a half day; days calculated before
/// that suggested the mark. A punch issue is flagged, never accepted silently.
pub(crate) const SUGGESTED: &str = concat!("replace(coalesce(d.detail->>'suggested', CASE WHEN d.first_in IS NULL AND d.status IN ('absent', 'absent_pending') AND NOT 'missed_punch' = ANY (d.flags) THEN 'uninformed_leave'
    WHEN (d.late_minutes > 0 OR d.early_minutes > 0 OR d.late_mark OR d.early_mark) AND 'permission_suggested' = ANY (d.flags) THEN 'permission'
    WHEN d.late_minutes > 0 OR d.early_minutes > 0 OR d.late_mark OR d.early_mark THEN 'half_day'
    WHEN d.status = 'half_day' OR ('missed_punch' = ANY (d.flags) AND d.status <> 'present') THEN 'half_day'
    WHEN d.flags && ", punch_flags_sql!(), " THEN 'flagged' ELSE 'accepted' END), 'mark', 'half_day')");

const REVIEWED: &str =
    "EXISTS (SELECT 1 FROM app.day_reviews x WHERE x.employee_id = d.employee_id AND x.work_date = d.work_date AND x.superseded_at IS NULL)";

/// Whose days the caller reviews: everyone with organisation scope (HR); otherwise, by each day's RV-01, the
/// employees reporting to them, or the employees of their branches.
fn push_reviewer(qb: &mut QueryBuilder<'static, Postgres>, scope: &Scope, me: Option<Uuid>) {
    if scope.org {
        qb.push("true");
        return;
    }
    qb.push("(false");
    if let Some(me) = me {
        qb.push(" OR (coalesce(d.detail->>'review_by', 'reporting_manager') = 'reporting_manager' AND jv.reporting_manager_id = ")
            .push_bind(me)
            .push(")");
    }
    if !scope.branches.is_empty() {
        qb.push(" OR (d.detail->>'review_by' = 'branch_manager' AND d.branch_id = ANY(").push_bind(scope.branches.clone()).push("))");
    }
    qb.push(")");
}

/// FROM employees, their current day on `date` (`d`) and its branch (`b`), the caller's days only.
fn push_days(qb: &mut QueryBuilder<'static, Postgres>, scope: &Scope, me: Option<Uuid>, date: NaiveDate, branch: Option<Uuid>) {
    push_from(qb, date);
    qb.push(" JOIN app.day_results d ON d.employee_id = e.id AND d.is_current AND d.work_date = ").push_bind(date);
    if let Some(b) = branch {
        qb.push(" AND d.branch_id = ").push_bind(b);
    }
    qb.push(" JOIN app.branches b ON b.id = d.branch_id WHERE ");
    push_reviewer(qb, scope, me);
}

/// How many of the caller's exceptions on `date` are still without a review.
async fn open_count(ctx: &mut Ctx, scope: &Scope, date: NaiveDate) -> ApiResult<i64> {
    let mut qb = QueryBuilder::new("SELECT count(*)");
    push_days(&mut qb, scope, ctx.employee_id, date, None);
    qb.push(format!(" AND {EXCEPTION} AND NOT {REVIEWED}"));
    Ok(qb.build_query_scalar().fetch_one(&mut *ctx.tx).await?)
}

/// GET /v1/attendance/review?date=&branch_id=&show=open|all — one day's exceptions for the caller to review
/// (default yesterday, still open ones). `show=all` adds the ones already reviewed.
pub async fn list(mut ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    let scope = ctx.scope(PERM)?;
    let (mut date, mut branch, mut all) = (today() - Duration::days(1), None, false);
    for (k, v) in query_pairs(raw)? {
        match k.as_str() {
            "date" => date = v.parse().map_err(|_| bad_param("date", "Use YYYY-MM-DD"))?,
            "branch_id" if !v.is_empty() => branch = Some(v.parse::<Uuid>().map_err(|_| bad_param("branch_id", "Not an id"))?),
            "branch_id" => {}
            "show" => all = v == "all",
            _ => return Err(AppError::unprocessable("unknown_field", "Unknown query parameter", format!("`{k}` is not supported")).into()),
        }
    }
    let kind = KIND;
    let mut qb = QueryBuilder::new(format!(
        "SELECT jsonb_build_object(
            'employee', jsonb_build_object('id', e.id, 'employee_code', e.employee_code, 'full_name', e.full_name),
            'employee_id', e.id, 'work_date', d.work_date, 'status', d.status, 'kind', {kind},
            'branch', jsonb_build_object('id', b.id, 'name', b.name, 'short_code', b.short_code),
            'department', (SELECT dp.name FROM app.departments dp WHERE dp.id = jv.department_id),
            'shift', d.detail->'shift', 'first_in', d.first_in, 'last_out', d.last_out, 'net_minutes', d.net_minutes,
            'late_minutes', d.late_minutes, 'early_minutes', d.early_minutes, 'late_mark', d.late_mark, 'early_mark', d.early_mark,
            'flags', to_jsonb(d.flags), 'deduction_days', d.deduction_days, 'permissions_left', d.detail->'permissions_left',
            'punches', d.detail->'punch_times',
            'suggested', {SUGGESTED},
            'review', {REVIEW})"
    ));
    push_days(&mut qb, &scope, ctx.employee_id, date, branch);
    qb.push(format!(" AND ({EXCEPTION} OR {REVIEWED})"));
    if !all {
        qb.push(format!(" AND NOT {REVIEWED}"));
    }
    qb.push(format!(" ORDER BY CASE {kind} WHEN 'absent' THEN 0 WHEN 'late_early' THEN 1 ELSE 2 END, b.short_code, e.employee_code LIMIT {MAX_ITEMS}"));
    let mut items: Vec<Value> = qb.build_query_scalar().fetch_all(&mut *ctx.tx).await?;
    let open = open_count(&mut ctx, &scope, date).await?;
    // An informed leave uses up a leave type the reviewer picks: the types, and each person's days left.
    let ids: Vec<Uuid> = items.iter().filter_map(|i| i["employee_id"].as_str().and_then(|x| x.parse().ok())).collect();
    let mut left = crate::leave::review_balances(&mut ctx.tx, &ids, date).await?;
    for i in items.iter_mut() {
        let e: Option<Uuid> = i["employee_id"].as_str().and_then(|x| x.parse().ok());
        i["leave_left"] = Value::Object(e.and_then(|e| left.remove(&e)).unwrap_or_default());
    }
    let types: Value = sqlx::query_scalar(
        "SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'paid', paid, 'negative_allowed', negative_allowed) ORDER BY NOT paid, code), '[]')
         FROM app.leave_types WHERE state = 'active'",
    )
    .fetch_one(&mut *ctx.tx)
    .await?;
    ctx.commit().await?;
    Ok(Json(json!({ "date": date, "open": open, "items": items, "leave_types": types })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Item {
    employee_id: Uuid,
    work_date: NaiveDate,
    outcome: String,
    note: Option<String>,
    /// A permission entered on someone's behalf: the local times it covers (both or neither; to before from = next day).
    from: Option<NaiveTime>,
    to: Option<NaiveTime>,
    /// For an informed leave: the leave type it uses up (required once the organisation has leave types).
    leave_type_id: Option<Uuid>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Submit {
    items: Vec<Item>,
}

/// POST /v1/attendance/review — saves the outcomes chosen; reviewing a day again replaces its outcome. The days are
/// recalculated in the background. Returns what was saved, what failed (locked or not the caller's), and how many
/// exceptions are still open on the dates sent.
pub async fn submit(mut ctx: Ctx, Body(raw): Body) -> ApiResult<Json<Value>> {
    let scope = ctx.scope(PERM)?;
    let req: Submit = parse(raw)?;
    if req.items.is_empty() || req.items.len() > MAX_ITEMS {
        return Err(AppError::validation(vec![FieldError::new("items", "invalid_value", format!("Send 1 to {MAX_ITEMS} days"))]).into());
    }
    if let Some(i) = req.items.iter().position(|i| !OUTCOMES.contains(&i.outcome.as_str())) {
        return Err(AppError::validation(vec![FieldError::new(&format!("items[{i}].outcome"), "invalid_value", OUTCOMES.join(", "))]).into());
    }
    if let Some(i) = req.items.iter().position(|i| i.from.is_some() != i.to.is_some() || (i.from.is_some() && (i.outcome != "permission" || i.from == i.to))) {
        return Err(AppError::validation(vec![FieldError::new(&format!("items[{i}].from"), "invalid_value", "Give both from and to, different, and only for a permission")]).into());
    }
    if let Some(i) = req.items.iter().position(|i| i.leave_type_id.is_some() && i.outcome != "informed_leave") {
        return Err(AppError::validation(vec![FieldError::new(&format!("items[{i}].leave_type_id"), "invalid_value", "A leave type goes only with an informed leave")]).into());
    }
    let has_types: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM app.leave_types WHERE state = 'active')").fetch_one(&mut *ctx.tx).await?;
    let (mut saved, mut unchanged, mut failed) = (0, 0, Vec::new());
    let mut by_date: BTreeMap<NaiveDate, Vec<Uuid>> = BTreeMap::new();
    for it in &req.items {
        let note = it.note.as_deref().map(str::trim).filter(|n| !n.is_empty()).map(str::to_string);
        let mut fail = |code: &str, message: &str| failed.push(json!({ "employee_id": it.employee_id, "work_date": it.work_date, "code": code, "message": message }));
        let mut qb = QueryBuilder::new("SELECT EXISTS (SELECT 1");
        push_days(&mut qb, &scope, ctx.employee_id, it.work_date, None);
        qb.push(" AND e.id = ").push_bind(it.employee_id).push(")");
        if !qb.build_query_scalar::<bool>().fetch_one(&mut *ctx.tx).await? {
            fail("not_found", "Not a day you review");
            continue;
        }
        if crate::periods::lock_on(&mut ctx.tx, it.employee_id, it.work_date).await?.is_some() {
            fail("date_locked", "The attendance period for this date is locked");
            continue;
        }
        if it.outcome == "informed_leave" && it.leave_type_id.is_none() && has_types {
            fail("leave_type_required", "Choose which leave this informed leave uses");
            continue;
        }
        let current: Option<(String, Option<String>, Option<NaiveTime>, Option<NaiveTime>, Option<Uuid>)> = sqlx::query_as(
            "SELECT outcome, note, permission_from, permission_to, leave_type_id FROM app.day_reviews WHERE employee_id = $1 AND work_date = $2 AND superseded_at IS NULL",
        )
        .bind(it.employee_id)
        .bind(it.work_date)
        .fetch_optional(&mut *ctx.tx)
        .await?;
        if current.as_ref().is_some_and(|(o, n, f, t, l)| *o == it.outcome && *n == note && *f == it.from && *t == it.to && *l == it.leave_type_id) {
            unchanged += 1;
            continue;
        }
        // Informed leave becomes an approved leave request using up the chosen type; any other outcome undoes it.
        let leave = if it.outcome == "informed_leave" { it.leave_type_id } else { None };
        if let Err(m) = crate::leave::review_leave(&mut ctx, it.employee_id, it.work_date, leave).await? {
            fail("leave_not_possible", &m);
            continue;
        }
        sqlx::query("UPDATE app.day_reviews SET superseded_at = now() WHERE employee_id = $1 AND work_date = $2 AND superseded_at IS NULL")
            .bind(it.employee_id)
            .bind(it.work_date)
            .execute(&mut *ctx.tx)
            .await?;
        sqlx::query("INSERT INTO app.day_reviews (org_id, employee_id, work_date, outcome, note, permission_from, permission_to, leave_type_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)")
            .bind(ctx.org_id)
            .bind(it.employee_id)
            .bind(it.work_date)
            .bind(&it.outcome)
            .bind(&note)
            .bind(it.from)
            .bind(it.to)
            .bind(leave)
            .execute(&mut *ctx.tx)
            .await?;
        let before = current.map(|c| json!({ "review": { "work_date": it.work_date, "outcome": c.0 } }));
        ctx.audit(PERM, "employee", it.employee_id, before, Some(json!({ "review": { "work_date": it.work_date, "outcome": it.outcome, "from": it.from, "to": it.to, "leave_type_id": leave } })), note.as_deref())
            .await?;
        by_date.entry(it.work_date).or_default().push(it.employee_id);
        saved += 1;
    }
    // The outbox recalculates the days (one event per date), so a large review returns at once.
    for (date, ids) in &by_date {
        ctx.event("RecalculationRequested", "organisation", ctx.org_id, json!({ "employee_ids": ids, "from": date, "to": date, "reason": "daily review" }))
            .await?;
    }
    let mut remaining = 0;
    let dates: Vec<NaiveDate> = req.items.iter().map(|i| i.work_date).collect::<std::collections::BTreeSet<_>>().into_iter().collect();
    for d in dates {
        remaining += open_count(&mut ctx, &scope, d).await?;
    }
    ctx.commit().await?;
    Ok(Json(json!({ "saved": saved, "unchanged": unchanged, "failed": failed, "remaining": remaining })))
}
