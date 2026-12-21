//! Leave (BRD 9.8, C08). Leave types are an organisation list set by HR (LM-01–12); balances come from an
//! insert-only ledger; requests are approved by the reporting manager and/or HR as the attendance policy says
//! (LM-13), with the sandwich rule (LM-16–20) applied when the request is raised. An approved request debits the
//! balance and recalculates its days, which then show as leave (days.rs). Credits and year end run nightly.

use crate::ctx::{if_match, stale, Ctx, Scope};
use crate::employees::{allowed, bad_param, em_settings, employee_response, push_from, push_scope, query_pairs, today, Access, Tx};
use crate::error::{parse, ApiResult, Body};
use crate::org::{item, set_state as org_set_state, Kind};
use crate::AppState;
use axum::extract::{Path, RawQuery};
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::{Duration, NaiveDate};
use payroll_core::leave::{self as rules, CreditMethod, JoinerRule, Neighbour, PlanDay, Portion, Sandwich, YearEndRule};
use payroll_core::policy::{AtSettings, NoAction};
use payroll_core::settings::OrSettings;
use serde::Deserialize;
use serde_json::{json, Value};
use shared::{AppError, FieldError};
use sqlx::QueryBuilder;
use std::collections::{HashMap, HashSet};
use uuid::Uuid;

const REQUEST: &str = "leave.request";
const APPROVE: &str = "leave.approve";
const MANAGE: &str = "leave.manage";
const TYPE: Kind = Kind { table: "leave_types", target: "leave_type", manage: MANAGE, code: "code", named: true, extra: &[] };
/// Off days looked at on each side of a request for the sandwich rule.
const SANDWICH_LOOK: i64 = 7;

fn refuse(code: &'static str, title: &'static str, detail: impl Into<String>) -> crate::error::ApiError {
    AppError::unprocessable(code, title, detail.into()).into()
}

fn need_reason(r: Option<String>) -> ApiResult<String> {
    r.map(|r| r.trim().to_string()).filter(|r| !r.is_empty()).ok_or_else(|| AppError::validation(vec![FieldError::new("reason", "required", "Give a reason")]).into())
}

fn enum_of<T: serde::de::DeserializeOwned>(s: &str) -> T {
    serde_json::from_value(json!(s)).expect("stored enum value")
}

/// First month of the leave year (OR-01).
async fn year_start_month(tx: &mut Tx, on: NaiveDate) -> ApiResult<u32> {
    let v: Option<Value> = sqlx::query_scalar(
        "SELECT setting_values FROM app.org_settings_versions WHERE settings_group = 'OR' AND valid_from <= $1 ORDER BY valid_from DESC, recorded_at DESC LIMIT 1",
    )
    .bind(on)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(v.and_then(|v| OrSettings::from_json(v).ok()).unwrap_or_default().leave_year_start_month)
}

// ---------- Leave types (Settings) ----------

#[derive(Debug, Clone, sqlx::FromRow)]
struct Lt {
    id: Uuid,
    code: String,
    name: String,
    paid: bool,
    half_day: bool,
    credit_method: String,
    credit_days: f64,
    days_worked_per_credit: Option<i32>,
    credit_at_start: bool,
    joiner_rule: String,
    max_balance: Option<f64>,
    negative_allowed: f64,
    min_notice_days: i32,
    max_consecutive_days: Option<i32>,
    back_date_days: Option<i32>,
    sandwich: bool,
    employee_type_ids: Vec<Uuid>,
    category_ids: Vec<Uuid>,
    after_probation: bool,
    state: String,
    lapse_each_period: bool,
    year_end: String,
    encash_max: Option<f64>,
    encash_rate: f64,
    encash_frequency: String,
}

const LT_COLS: &str = "id, code, name, paid, half_day, credit_method::text, credit_days::float8, days_worked_per_credit, credit_at_start,
    joiner_rule::text, max_balance::float8, negative_allowed::float8,
    min_notice_days, max_consecutive_days, back_date_days, sandwich, employee_type_ids, category_ids, after_probation, state::text, lapse_each_period,
    year_end::text, encash_max::float8, encash_rate::float8, encash_frequency";

async fn load_type(tx: &mut Tx, id: Uuid) -> ApiResult<Option<Lt>> {
    Ok(sqlx::query_as::<_, Lt>(&format!("SELECT {LT_COLS} FROM app.leave_types WHERE id = $1")).bind(id).fetch_optional(&mut **tx).await?)
}

async fn active_types(tx: &mut Tx) -> ApiResult<Vec<Lt>> {
    Ok(sqlx::query_as::<_, Lt>(&format!("SELECT {LT_COLS} FROM app.leave_types WHERE state = 'active' ORDER BY code")).fetch_all(&mut **tx).await?)
}

/// GET /v1/leave/types — anyone with a leave permission (employees need the names to apply).
pub async fn types(mut ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    if ![REQUEST, APPROVE, MANAGE].iter().any(|p| ctx.has(p)) {
        return Err(AppError::forbidden().into());
    }
    let mut state = None;
    for (k, v) in query_pairs(raw)? {
        match k.as_str() {
            "state" if v == "active" || v == "inactive" => state = Some(v),
            "state" => return Err(bad_param("state", "active or inactive").into()),
            _ => return Err(AppError::unprocessable("unknown_field", "Unknown query parameter", format!("`{k}` is not supported")).into()),
        }
    }
    let items: Value = sqlx::query_scalar(&format!(
        "SELECT coalesce(jsonb_agg({} || jsonb_build_object('used', EXISTS (SELECT 1 FROM app.leave_requests r WHERE r.leave_type_id = t.id)) ORDER BY t.code), '[]')
         FROM app.leave_types t WHERE ($1::text IS NULL OR t.state::text = $1)",
        crate::org::ITEM
    ))
    .bind(state)
    .fetch_one(&mut *ctx.tx)
    .await?;
    ctx.commit().await?;
    Ok(Json(json!({ "items": items })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct TypeBody {
    code: Option<String>,
    name: Option<String>,
    #[serde(default = "yes")]
    paid: bool,
    #[serde(default = "yes")]
    half_day: bool,
    #[serde(default = "monthly")]
    credit_method: String,
    #[serde(default)]
    credit_days: f64,
    days_worked_per_credit: Option<i32>,
    #[serde(default)]
    credit_at_start: bool,
    #[serde(default = "prorated")]
    joiner_rule: String,
    max_balance: Option<f64>,
    #[serde(default = "lapse")]
    year_end: String,
    carry_max: Option<f64>,
    encash_max: Option<f64>,
    #[serde(default = "one")]
    encash_rate: f64,
    #[serde(default)]
    negative_allowed: f64,
    #[serde(default)]
    min_notice_days: i32,
    max_consecutive_days: Option<i32>,
    #[serde(default = "three")]
    back_date_days: Option<i32>,
    #[serde(default = "yes")]
    sandwich: bool,
    #[serde(default)]
    employee_type_ids: Vec<Uuid>,
    #[serde(default)]
    category_ids: Vec<Uuid>,
    #[serde(default)]
    after_probation: bool,
    #[serde(default)]
    lapse_each_period: bool,
    #[serde(default = "yearly")]
    encash_frequency: String,
}
fn yearly() -> String {
    "yearly".into()
}
fn yes() -> bool {
    true
}
fn monthly() -> String {
    "monthly".into()
}
fn prorated() -> String {
    "prorated".into()
}
fn lapse() -> String {
    "lapse".into()
}
fn one() -> f64 {
    1.0
}
fn three() -> Option<i32> {
    Some(3)
}

fn half_steps(x: f64) -> bool {
    (x * 2.0).fract().abs() < 1e-9
}

async fn check_type(ctx: &mut Ctx, b: &mut TypeBody, except: Option<Uuid>) -> ApiResult<()> {
    let mut errs = Vec::new();
    b.code = b.code.as_deref().map(|c| c.trim().to_uppercase()).filter(|c| !c.is_empty());
    b.name = b.name.as_deref().map(|c| c.trim().to_string()).filter(|c| !c.is_empty());
    match &b.code {
        None => errs.push(FieldError::new("code", "required", "Give a short code, such as CL")),
        Some(c) if c.len() > 8 || !c.chars().all(|x| x.is_ascii_alphanumeric()) => errs.push(FieldError::new("code", "invalid_value", "Up to 8 letters or digits")),
        _ => {}
    }
    if b.name.is_none() {
        errs.push(FieldError::new("name", "required", "Give the leave type a name"));
    }
    if !["none", "yearly_grant", "monthly", "quarterly", "days_worked"].contains(&b.credit_method.as_str()) {
        errs.push(FieldError::new("credit_method", "invalid_value", "Choose how this leave is credited"));
    }
    if !b.paid {
        b.credit_method = "none".into();
    }
    if b.credit_method != "none" && !(b.credit_days > 0.0 && b.credit_days <= 366.0 && half_steps(b.credit_days)) {
        errs.push(FieldError::new("credit_days", "invalid_value", "Days credited each time: more than 0, in half days"));
    }
    if b.credit_method == "days_worked" && !b.days_worked_per_credit.is_some_and(|n| (1..=366).contains(&n)) {
        errs.push(FieldError::new("days_worked_per_credit", "required", "Days worked for each credit, such as 20"));
    }
    if b.credit_method != "days_worked" {
        b.days_worked_per_credit = None;
    }
    if !["prorated", "full", "none"].contains(&b.joiner_rule.as_str()) {
        errs.push(FieldError::new("joiner_rule", "invalid_value", "Pro-rated, full or none"));
    }
    // LM-06a: days that must be used in their own month or quarter are credited on its first day and lapse on its last.
    if b.lapse_each_period {
        if !b.paid || !["monthly", "quarterly"].contains(&b.credit_method.as_str()) {
            errs.push(FieldError::new("year_end", "invalid_value", "Days can lapse each month or quarter only for leave credited every month or quarter"));
        }
        b.credit_at_start = true;
        b.year_end = "lapse".into();
        b.carry_max = None;
        b.encash_max = None;
    }
    if !["lapse", "carry_forward", "encash", "carry_then_encash"].contains(&b.year_end.as_str()) {
        errs.push(FieldError::new("year_end", "invalid_value", "Choose what happens at the end of the year"));
    }
    for (k, v) in [("max_balance", b.max_balance), ("carry_max", b.carry_max), ("encash_max", b.encash_max)] {
        if v.is_some_and(|v| !(0.0..=999.0).contains(&v) || !half_steps(v)) {
            errs.push(FieldError::new(k, "invalid_value", "0 to 999 days, in half days"));
        }
    }
    if !["weekly", "monthly", "quarterly", "yearly"].contains(&b.encash_frequency.as_str()) {
        errs.push(FieldError::new("encash_frequency", "invalid_value", "Weekly, monthly, quarterly or yearly"));
    } else if b.encash_frequency != "yearly" && b.year_end != "encash" {
        // Paying out every period only makes sense when what is left is encashed.
        b.encash_frequency = "yearly".into();
    }
    if !(b.encash_rate > 0.0 && b.encash_rate <= 10.0) {
        errs.push(FieldError::new("encash_rate", "invalid_value", "Between 0 and 10 times a day's pay"));
    }
    if !(0.0..=365.0).contains(&b.negative_allowed) || !half_steps(b.negative_allowed) {
        errs.push(FieldError::new("negative_allowed", "invalid_value", "0 to 365 days, in half days"));
    }
    if !(0..=365).contains(&b.min_notice_days) {
        errs.push(FieldError::new("min_notice_days", "invalid_value", "0 to 365 days"));
    }
    if b.max_consecutive_days.is_some_and(|n| !(1..=366).contains(&n)) {
        errs.push(FieldError::new("max_consecutive_days", "invalid_value", "1 to 366 days, or leave it empty"));
    }
    if b.back_date_days.is_some_and(|n| !(0..=366).contains(&n)) {
        errs.push(FieldError::new("back_date_days", "invalid_value", "0 to 366 days, or leave it empty"));
    }
    if let Some(c) = &b.code {
        let taken: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM app.leave_types WHERE code = $1 AND id IS DISTINCT FROM $2)").bind(c).bind(except).fetch_one(&mut *ctx.tx).await?;
        if taken {
            errs.push(FieldError::new("code", "duplicate", "This code is already used"));
        }
    }
    if let Some(n) = &b.name {
        let taken: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM app.leave_types WHERE lower(name) = lower($1) AND id IS DISTINCT FROM $2)").bind(n).bind(except).fetch_one(&mut *ctx.tx).await?;
        if taken {
            errs.push(FieldError::new("name", "duplicate", "This name is already used"));
        }
    }
    for (k, ids, table) in [("employee_type_ids", &b.employee_type_ids, "employee_types"), ("category_ids", &b.category_ids, "categories")] {
        let known: i64 = sqlx::query_scalar(&format!("SELECT count(*) FROM app.{table} WHERE id = ANY($1)")).bind(ids).fetch_one(&mut *ctx.tx).await?;
        if known as usize != ids.iter().collect::<HashSet<_>>().len() {
            errs.push(FieldError::new(k, "not_found", "One of these is not in the list"));
        }
    }
    if !errs.is_empty() {
        return Err(AppError::validation(errs).into());
    }
    Ok(())
}

const TYPE_SET: &str = "code = $2, name = $3, paid = $4, half_day = $5, credit_method = $6::app.leave_credit_method, credit_days = $7::float8,
    days_worked_per_credit = $8, credit_at_start = $9, joiner_rule = $10::app.leave_joiner_rule, max_balance = $11::float8,
    year_end = $12::app.leave_year_end, carry_max = $13::float8, encash_max = $14::float8, encash_rate = $15::float8,
    negative_allowed = $16::float8, min_notice_days = $17, max_consecutive_days = $18, back_date_days = $19, sandwich = $20,
    employee_type_ids = $21, category_ids = $22, after_probation = $23, lapse_each_period = $24, encash_frequency = $25";

fn bind_type<'q>(q: sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments>, b: &'q TypeBody) -> sqlx::query::Query<'q, sqlx::Postgres, sqlx::postgres::PgArguments> {
    q.bind(b.code.clone())
        .bind(b.name.clone())
        .bind(b.paid)
        .bind(b.half_day)
        .bind(&b.credit_method)
        .bind(b.credit_days)
        .bind(b.days_worked_per_credit)
        .bind(b.credit_at_start)
        .bind(&b.joiner_rule)
        .bind(b.max_balance)
        .bind(&b.year_end)
        .bind(b.carry_max)
        .bind(b.encash_max)
        .bind(b.encash_rate)
        .bind(b.negative_allowed)
        .bind(b.min_notice_days)
        .bind(b.max_consecutive_days)
        .bind(b.back_date_days)
        .bind(b.sandwich)
        .bind(&b.employee_type_ids)
        .bind(&b.category_ids)
        .bind(b.after_probation)
        .bind(b.lapse_each_period)
        .bind(&b.encash_frequency)
}

/// POST /v1/leave/types
pub async fn type_create(mut ctx: Ctx, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    ctx.scope(MANAGE)?;
    if let Some((s, b)) = ctx.idempotency_begin(&headers, "POST /v1/leave/types", &raw).await? {
        return Ok(employee_response(StatusCode::from_u16(s).unwrap_or(StatusCode::OK), b));
    }
    let mut b: TypeBody = parse(raw)?;
    check_type(&mut ctx, &mut b, None).await?;
    let id = Uuid::new_v4();
    // Insert then set every field with the same statement as an edit, so both paths check and store alike.
    sqlx::query("INSERT INTO app.leave_types (id, org_id, code, name, credit_method) VALUES ($1, $2, $3, $4, 'none')")
        .bind(id)
        .bind(ctx.org_id)
        .bind(b.code.clone())
        .bind(b.name.clone())
        .execute(&mut *ctx.tx)
        .await?;
    bind_type(sqlx::query(&format!("UPDATE app.leave_types SET {TYPE_SET} WHERE id = $1")).bind(id), &b).execute(&mut *ctx.tx).await?;
    let doc = item(&mut ctx.tx, TYPE.table, id).await?;
    ctx.audit(MANAGE, TYPE.target, id, None, Some(doc.clone()), None).await?;
    ctx.idempotency_finish(&headers, 201, &doc).await?;
    ctx.commit().await?;
    Ok(employee_response(StatusCode::CREATED, doc))
}

/// PATCH /v1/leave/types/{id} — the full type, with If-Match. Changes apply to requests raised and credits
/// posted from now on; what was already debited or credited stays.
pub async fn type_patch(mut ctx: Ctx, Path(id): Path<Uuid>, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    ctx.scope(MANAGE)?;
    let expected = if_match(&headers)?;
    let v: i32 = sqlx::query_scalar("SELECT row_version FROM app.leave_types WHERE id = $1 FOR UPDATE").bind(id).fetch_optional(&mut *ctx.tx).await?.ok_or_else(AppError::not_found)?;
    if v != expected {
        return Err(stale(v));
    }
    let mut b: TypeBody = parse(raw)?;
    check_type(&mut ctx, &mut b, Some(id)).await?;
    let old = item(&mut ctx.tx, TYPE.table, id).await?;
    let used: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM app.leave_requests WHERE leave_type_id = $1)").bind(id).fetch_one(&mut *ctx.tx).await?;
    if old["paid"] != json!(b.paid) && used {
        return Err(AppError::conflict("in_use", "Leave type in use", "Leave has been taken under this type, so paid or unpaid can't change. Make a new type instead.").into());
    }
    bind_type(sqlx::query(&format!("UPDATE app.leave_types SET {TYPE_SET}, row_version = row_version + 1 WHERE id = $1")).bind(id), &b).execute(&mut *ctx.tx).await?;
    let new = item(&mut ctx.tx, TYPE.table, id).await?;
    ctx.audit(MANAGE, TYPE.target, id, Some(old), Some(new.clone()), None).await?;
    ctx.commit().await?;
    Ok(employee_response(StatusCode::OK, new))
}

pub async fn type_deactivate(ctx: Ctx, Path(id): Path<Uuid>, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    org_set_state(ctx, &TYPE, id, headers, raw, "inactive").await
}
pub async fn type_activate(ctx: Ctx, Path(id): Path<Uuid>, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    org_set_state(ctx, &TYPE, id, headers, raw, "active").await
}

// ---------- Employment and eligibility ----------

struct Emp {
    employee_type: Uuid,
    category: Uuid,
    joined: NaiveDate,
    left: Option<NaiveDate>,
    probation_end: Option<NaiveDate>,
}

async fn employment(tx: &mut Tx, employee: Uuid, on: NaiveDate) -> ApiResult<Option<Emp>> {
    let r: Option<(Uuid, Uuid, NaiveDate, Option<NaiveDate>, Option<NaiveDate>)> = sqlx::query_as(
        "SELECT jv.employee_type_id, jv.category_id, ep.joining_date, ep.last_working_day, ep.probation_end_date
         FROM app.employee_job_versions jv JOIN app.employment_periods ep ON ep.id = jv.employment_period_id
         WHERE jv.employee_id = $1 AND jv.state = 'active' AND jv.valid @> $2::date",
    )
    .bind(employee)
    .bind(on)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(r.map(|(employee_type, category, joined, left, probation_end)| Emp { employee_type, category, joined, left, probation_end }))
}

fn eligible(t: &Lt, e: &Emp, on: NaiveDate) -> bool {
    (t.employee_type_ids.is_empty() || t.employee_type_ids.contains(&e.employee_type))
        && (t.category_ids.is_empty() || t.category_ids.contains(&e.category))
        && (!t.after_probation || e.probation_end.is_none_or(|p| p < on))
}

async fn balance(tx: &mut Tx, employee: Uuid, t: Uuid, year: NaiveDate) -> ApiResult<f64> {
    Ok(sqlx::query_scalar("SELECT coalesce(sum(days), 0)::float8 FROM app.leave_ledger WHERE employee_id = $1 AND leave_type_id = $2 AND leave_year = $3")
        .bind(employee)
        .bind(t)
        .bind(year)
        .fetch_one(&mut **tx)
        .await?)
}

/// Days asked for and not decided yet in the leave year, other than `except`.
async fn pending(tx: &mut Tx, employee: Uuid, t: Uuid, year: NaiveDate, except: Option<Uuid>) -> ApiResult<f64> {
    Ok(sqlx::query_scalar(
        "SELECT coalesce(sum(days), 0)::float8 FROM app.leave_requests WHERE employee_id = $1 AND leave_type_id = $2 AND state IN ('pending', 'escalated')
           AND from_date >= $3 AND from_date < ($3 + interval '1 year') AND id IS DISTINCT FROM $4",
    )
    .bind(employee)
    .bind(t)
    .bind(year)
    .bind(except)
    .fetch_one(&mut **tx)
    .await?)
}

// ---------- Requests ----------

/// The reporting manager on the request's first day, when the manager has an active user (else NULL).
const MANAGER: &str = "(SELECT mj.reporting_manager_id FROM app.employee_job_versions mj
      JOIN app.users mu ON mu.employee_id = mj.reporting_manager_id AND mu.state = 'active'
      WHERE mj.employee_id = r.employee_id AND mj.state = 'active' AND mj.valid @> r.from_date LIMIT 1)";

/// Waiting for the reporting manager (level 1); otherwise HR decides (also when there is no manager).
fn manager_stage() -> String {
    format!("(r.state = 'pending' AND r.current_level = 1 AND {MANAGER} IS NOT NULL)")
}

fn hr_level(s: &Scope) -> bool {
    s.org || !s.branches.is_empty() || !s.departments.is_empty()
}

fn doc() -> String {
    format!(
        "jsonb_build_object('id', r.id, 'employee', jsonb_build_object('id', e.id, 'employee_code', e.employee_code, 'full_name', e.full_name),
        'leave_type', jsonb_build_object('id', t.id, 'code', t.code, 'name', t.name, 'paid', t.paid),
        'from_date', r.from_date, 'to_date', r.to_date, 'first_day', r.first_day, 'last_day', r.last_day, 'days', r.days::float8,
        'reason', r.reason, 'state', r.state, 'level', r.current_level, 'levels', r.levels, 'on_behalf', r.on_behalf, 'source', r.source,
        'raised_by', r.raised_by, 'escalated_at', r.escalated_at, 'cancel_reason', r.cancel_reason, 'created_at', r.created_at, 'version', r.row_version,
        'current_approver', CASE WHEN r.state NOT IN ('pending', 'escalated') THEN NULL WHEN {} THEN 'manager' ELSE 'hr' END,
        'day_list', (SELECT coalesce(jsonb_agg(jsonb_build_object('date', d.work_date, 'portion', d.portion, 'kind', d.kind, 'counted', d.counted::float8, 'paid', d.paid)
                     ORDER BY d.work_date), '[]') FROM app.leave_request_days d WHERE d.request_id = r.id),
        'decisions', (SELECT coalesce(jsonb_agg(jsonb_build_object('level', x.level, 'action', x.action, 'actor', x.actor_id, 'reason', x.reason,
                      'at', x.decided_at) ORDER BY x.id), '[]') FROM app.leave_decisions x WHERE x.request_id = r.id))",
        manager_stage()
    )
}
const FROM: &str = " FROM app.leave_requests r JOIN app.employees e ON e.id = r.employee_id JOIN app.leave_types t ON t.id = r.leave_type_id";

async fn request_doc(tx: &mut Tx, id: Uuid) -> ApiResult<Value> {
    Ok(sqlx::query_scalar(&format!("SELECT {}{FROM} WHERE r.id = $1", doc())).bind(id).fetch_one(&mut **tx).await?)
}

/// Not working on the date: a weekly off or holiday. None = not employed that day.
async fn off_day(tx: &mut Tx, employee: Uuid, d: NaiveDate, s: &AtSettings) -> ApiResult<Option<bool>> {
    Ok(crate::days::schedule(tx, employee, d, s).await?.map(|x| x.weekly_off || x.holiday))
}

/// The day beyond an off run: approved full-day leave, a day calculated as absent, or anything else.
async fn neighbour(tx: &mut Tx, employee: Uuid, d: NaiveDate) -> ApiResult<Neighbour> {
    let (leave, absent): (bool, bool) = sqlx::query_as(
        "SELECT EXISTS (SELECT 1 FROM app.leave_request_days x JOIN app.leave_requests r ON r.id = x.request_id
                        WHERE x.employee_id = $1 AND x.work_date = $2 AND r.state = 'approved' AND x.portion = 'full' AND x.kind <> 'off'),
                EXISTS (SELECT 1 FROM app.day_results WHERE employee_id = $1 AND work_date = $2 AND is_current AND status IN ('absent', 'absent_pending'))",
    )
    .bind(employee)
    .bind(d)
    .fetch_one(&mut **tx)
    .await?;
    Ok(if leave {
        Neighbour::Leave
    } else if absent {
        Neighbour::Absent
    } else {
        Neighbour::Other
    })
}

/// Dates already taken by a live request of the employee, with the part of the day.
async fn taken_days(tx: &mut Tx, employee: Uuid, from: NaiveDate, to: NaiveDate, except: Option<Uuid>) -> ApiResult<Vec<(NaiveDate, String)>> {
    Ok(sqlx::query_as(
        "SELECT x.work_date, x.portion FROM app.leave_request_days x JOIN app.leave_requests r ON r.id = x.request_id
         WHERE x.employee_id = $1 AND x.work_date BETWEEN $2 AND $3 AND r.state IN ('pending', 'escalated', 'approved') AND r.id IS DISTINCT FROM $4",
    )
    .bind(employee)
    .bind(from)
    .bind(to)
    .bind(except)
    .fetch_all(&mut **tx)
    .await?)
}

/// The days a request would take, with the sandwich rule applied (LM-16–20).
async fn plan_request(tx: &mut Tx, employee: Uuid, t: &Lt, from: NaiveDate, to: NaiveDate, first: Portion, last: Portion, s: &AtSettings) -> ApiResult<Vec<PlanDay>> {
    let mut off = HashMap::new();
    for d in from.iter_days().take_while(|d| *d <= to) {
        match off_day(tx, employee, d, s).await? {
            Some(o) => off.insert(d, o),
            None => return Err(refuse("outside_employment", "Not employed then", format!("There is no employment on {}", d.format("%d %b %Y")))),
        };
    }
    let sw = Sandwich { on: s.sandwich, covered: t.sandwich, sides: s.sandwich_sides, one_side: s.sandwich_one_side, counts_as: s.sandwich_counts_as };
    let taken: HashSet<NaiveDate> = taken_days(tx, employee, from - Duration::days(SANDWICH_LOOK), to + Duration::days(SANDWICH_LOOK), None).await?.into_iter().map(|x| x.0).collect();
    let mut sides: Vec<(Vec<NaiveDate>, Neighbour)> = Vec::new();
    for dir in [-1i64, 1] {
        let (mut run, mut far) = (Vec::new(), Neighbour::Other);
        if sw.on && sw.covered {
            let mut d = if dir < 0 { from } else { to };
            for _ in 0..SANDWICH_LOOK {
                d += Duration::days(dir);
                match off_day(tx, employee, d, s).await? {
                    Some(true) if !taken.contains(&d) => run.push(d),
                    Some(false) => {
                        far = neighbour(tx, employee, d).await?;
                        break;
                    }
                    _ => break,
                }
            }
        }
        if far == Neighbour::Other && !sw.one_side {
            run.clear();
        }
        sides.push((run, far));
    }
    Ok(rules::plan(from, to, first, last, t.paid, &|d| off.get(&d).copied().unwrap_or(false), sw, (&sides[0].0, sides[0].1), (&sides[1].0, sides[1].1)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct NewRequest {
    employee_id: Option<Uuid>,
    leave_type_id: Uuid,
    from_date: NaiveDate,
    to_date: Option<NaiveDate>,
    first_day: Option<String>,
    last_day: Option<String>,
    reason: Option<String>,
}

/// Everything checked before a request is saved; also the preview.
struct Checked {
    employee: Uuid,
    t: Lt,
    to: NaiveDate,
    first: Portion,
    last: Portion,
    plan: Vec<PlanDay>,
    days: f64,
    year: NaiveDate,
    on_behalf: bool,
    available: Option<f64>,
    s: AtSettings,
}

async fn check_request(ctx: &mut Ctx, req: &NewRequest) -> ApiResult<Checked> {
    let employee = req.employee_id.or(ctx.employee_id).ok_or_else(|| AppError::validation(vec![FieldError::new("employee_id", "required", "Choose the employee")]))?;
    let on_behalf = ctx.employee_id != Some(employee);
    if on_behalf {
        // HR applies on someone's behalf (leave.manage, edit scope).
        ctx.scope(MANAGE)?;
        let em = em_settings(&mut ctx.tx, today()).await?;
        if !allowed(ctx, employee, MANAGE, Access::Edit, &em).await? {
            return Err(AppError::not_found().into());
        }
    } else {
        ctx.scope(REQUEST)?;
    }
    let t = load_type(&mut ctx.tx, req.leave_type_id).await?.filter(|t| t.state == "active").ok_or_else(|| AppError::validation(vec![FieldError::new("leave_type_id", "not_found", "Choose a leave type")]))?;
    let to = req.to_date.unwrap_or(req.from_date);
    let from = req.from_date;
    if to < from {
        return Err(AppError::validation(vec![FieldError::new("to_date", "invalid_value", "The last day can't be before the first")]).into());
    }
    if (to - from).num_days() > 366 {
        return Err(AppError::validation(vec![FieldError::new("to_date", "invalid_value", "One request covers a year at most")]).into());
    }
    let first = Portion::parse(req.first_day.as_deref().unwrap_or("full")).ok_or_else(|| AppError::validation(vec![FieldError::new("first_day", "invalid_value", "Full day, first half or second half")]))?;
    let last = Portion::parse(req.last_day.as_deref().unwrap_or("full")).filter(|p| *p != Portion::SecondHalf).ok_or_else(|| AppError::validation(vec![FieldError::new("last_day", "invalid_value", "Full day or first half")]))?;
    if from != to && first == Portion::FirstHalf {
        return Err(AppError::validation(vec![FieldError::new("first_day", "invalid_value", "A leave of more than one day can start in the second half only")]).into());
    }
    if (first != Portion::Full || last != Portion::Full) && !t.half_day {
        return Err(refuse("half_day_not_allowed", "Half days not allowed", format!("{} is taken in full days only", t.name)));
    }
    let Some(emp) = employment(&mut ctx.tx, employee, from).await? else {
        return Err(refuse("outside_employment", "Not employed then", "There is no employment on the first day"));
    };
    if !eligible(&t, &emp, from) {
        return Err(refuse("not_eligible", "Not eligible", format!("{} isn't available to this employee", t.name)));
    }
    let start_month = year_start_month(&mut ctx.tx, from).await?;
    let year = rules::leave_year(from, start_month);
    if rules::leave_year(to, start_month) != year {
        return Err(refuse("spans_leave_years", "Crosses the leave year", "Split the leave at the start of the new leave year"));
    }
    let now = today();
    if !on_behalf {
        if from < now && t.back_date_days.is_none_or(|n| (now - from).num_days() > n as i64) {
            return Err(refuse(
                "too_late",
                "Too late to ask",
                match t.back_date_days {
                    None | Some(0) => format!("{} can't be asked for after the day", t.name),
                    Some(n) => format!("{} can be asked for up to {n} days after the day", t.name),
                },
            ));
        }
        if from >= now && (from - now).num_days() < t.min_notice_days as i64 {
            return Err(refuse("notice_too_short", "Too short notice", format!("{} needs {} days' notice", t.name, t.min_notice_days)));
        }
    }
    for d in [from, to] {
        if let Some(l) = crate::periods::lock_on(&mut ctx.tx, employee, d).await? {
            return Err(crate::periods::date_locked(l, d));
        }
    }
    let s = crate::policies::settings_for(&mut ctx.tx, employee, from).await?;
    let plan = plan_request(&mut ctx.tx, employee, &t, from, to, first, last, &s).await?;
    if rules::length(&plan) == 0.0 {
        return Err(refuse("no_working_days", "Nothing to take", "Every day asked for is a weekly off or holiday"));
    }
    if let Some(m) = t.max_consecutive_days {
        if rules::length(&plan) > m as f64 {
            return Err(refuse("too_long", "Too many days", format!("{} allows at most {m} days in one request", t.name)));
        }
    }
    // Half days of the same date may be two requests; a full day may not overlap anything.
    let lo = plan.first().map_or(from, |p| p.date);
    let hi = plan.last().map_or(to, |p| p.date);
    let taken = taken_days(&mut ctx.tx, employee, lo, hi, None).await?;
    if let Some((d, _)) = taken.iter().find(|(d, p)| plan.iter().any(|x| x.date == *d && (x.portion == Portion::Full || p == "full" || p == x.portion.as_str()))) {
        return Err(AppError::conflict("overlaps", "Already on leave", format!("There is already leave asked for or approved on {}", d.format("%d %b %Y"))).into());
    }
    let days = rules::debit(&plan);
    let available = if t.paid {
        let a = balance(&mut ctx.tx, employee, t.id, year).await? - pending(&mut ctx.tx, employee, t.id, year, None).await?;
        if a - days < -t.negative_allowed - 1e-9 {
            return Err(refuse("insufficient_balance", "Not enough leave", format!("{} has {a} days available; this needs {days}", t.name)));
        }
        Some(a)
    } else {
        None
    };
    Ok(Checked { employee, t, to, first, last, plan, days, year, on_behalf, available, s })
}

fn plan_json(plan: &[PlanDay]) -> Value {
    json!(plan.iter().map(|p| json!({ "date": p.date, "portion": p.portion, "kind": p.kind, "counted": p.counted, "paid": p.paid })).collect::<Vec<_>>())
}

/// POST /v1/leave/requests/preview — the days a request would take and the balance, without saving.
pub async fn preview(mut ctx: Ctx, Body(raw): Body) -> ApiResult<Json<Value>> {
    let req: NewRequest = parse(raw)?;
    let c = check_request(&mut ctx, &req).await?;
    ctx.commit().await?;
    Ok(Json(json!({ "days": c.days, "length": rules::length(&c.plan), "available": c.available, "day_list": plan_json(&c.plan), "leave_year": c.year })))
}

async fn decision(ctx: &mut Ctx, id: Uuid, level: i16, action: &str, actor: Option<Uuid>, reason: Option<&str>) -> ApiResult<()> {
    sqlx::query("INSERT INTO app.leave_decisions (org_id, request_id, level, action, actor_id, reason) VALUES ($1, $2, $3, $4::app.decision_action, $5, $6)")
        .bind(ctx.org_id)
        .bind(id)
        .bind(level)
        .bind(action)
        .bind(actor)
        .bind(reason)
        .execute(&mut *ctx.tx)
        .await?;
    Ok(())
}

async fn set_state(ctx: &mut Ctx, id: Uuid, state: &str, level: i16) -> ApiResult<()> {
    sqlx::query(
        "UPDATE app.leave_requests SET state = $2::app.leave_state, current_level = $3, row_version = row_version + 1,
           escalated_at = CASE WHEN $2 = 'escalated' THEN now() ELSE escalated_at END WHERE id = $1",
    )
    .bind(id)
    .bind(state)
    .bind(level)
    .execute(&mut *ctx.tx)
    .await?;
    Ok(())
}

/// The span of a request's days (sandwiched days may sit outside from–to).
async fn span(tx: &mut Tx, id: Uuid) -> ApiResult<(Uuid, NaiveDate, NaiveDate)> {
    Ok(sqlx::query_as(
        "SELECT r.employee_id, least(r.from_date, min(d.work_date)), greatest(r.to_date, max(d.work_date))
         FROM app.leave_requests r LEFT JOIN app.leave_request_days d ON d.request_id = r.id WHERE r.id = $1 GROUP BY r.id",
    )
    .bind(id)
    .fetch_one(&mut **tx)
    .await?)
}

/// An approved request: debit the balance (paid types) and recalculate its days.
async fn apply(ctx: &mut Ctx, id: Uuid) -> ApiResult<()> {
    let (employee, t, days, paid, from): (Uuid, Uuid, f64, bool, NaiveDate) = sqlx::query_as(
        "SELECT r.employee_id, r.leave_type_id, r.days::float8, t.paid, r.from_date FROM app.leave_requests r JOIN app.leave_types t ON t.id = r.leave_type_id WHERE r.id = $1",
    )
    .bind(id)
    .fetch_one(&mut *ctx.tx)
    .await?;
    if paid && days > 0.0 {
        let year = rules::leave_year(from, year_start_month(&mut ctx.tx, from).await?);
        ledger(ctx, employee, t, year, "debit", -days, None, Some(id), None, None).await?;
    }
    recalc(ctx, id, "leave approved").await
}

async fn recalc(ctx: &mut Ctx, id: Uuid, reason: &str) -> ApiResult<()> {
    let (employee, lo, hi) = span(&mut ctx.tx, id).await?;
    let hi = hi.min(today());
    if lo <= hi {
        ctx.event("RecalculationRequested", "employee", employee, json!({ "employee_ids": [employee], "from": lo, "to": hi, "reason": reason })).await?;
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn ledger(ctx: &mut Ctx, employee: Uuid, t: Uuid, year: NaiveDate, kind: &str, days: f64, period: Option<NaiveDate>, request: Option<Uuid>, rate: Option<f64>, note: Option<&str>) -> ApiResult<bool> {
    let n = sqlx::query(
        "INSERT INTO app.leave_ledger (org_id, employee_id, leave_type_id, leave_year, kind, days, period, request_id, encash_rate, note, created_by)
         VALUES ($1, $2, $3, $4, $5::app.leave_entry_kind, $6::float8, $7, $8, $9::float8, $10, $11)
         ON CONFLICT (employee_id, leave_type_id, kind, period) WHERE kind IN ('grant', 'accrual', 'joiner', 'carry_in', 'carry_out', 'lapse', 'encash') DO NOTHING",
    )
    .bind(ctx.org_id)
    .bind(employee)
    .bind(t)
    .bind(year)
    .bind(kind)
    .bind(days)
    .bind(period)
    .bind(request)
    .bind(rate)
    .bind(note)
    .bind((!ctx.user_id.is_nil()).then_some(ctx.user_id))
    .execute(&mut *ctx.tx)
    .await?
    .rows_affected();
    Ok(n > 0)
}

/// POST /v1/leave/requests — own leave (leave.request) or on someone's behalf (leave.manage, approved at once).
pub async fn create(mut ctx: Ctx, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    if let Some((s, b)) = ctx.idempotency_begin(&headers, "POST /v1/leave/requests", &raw).await? {
        return Ok((StatusCode::from_u16(s).unwrap_or(StatusCode::OK), Json(b)).into_response());
    }
    let req: NewRequest = parse(raw)?;
    let reason = need_reason(req.reason.clone())?;
    let c = check_request(&mut ctx, &req).await?;
    let levels = c.s.leave_levels.clamp(1, 2) as i16;
    let state = if c.on_behalf { "approved" } else { "pending" };
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO app.leave_requests (org_id, employee_id, leave_type_id, from_date, to_date, first_day, last_day, days, reason, raised_by, on_behalf, levels, current_level, state)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::float8, $9, $10, $11, $12, $13, $14::app.leave_state) RETURNING id",
    )
    .bind(ctx.org_id)
    .bind(c.employee)
    .bind(c.t.id)
    .bind(req.from_date)
    .bind(c.to)
    .bind(c.first.as_str())
    .bind(c.last.as_str())
    .bind(c.days)
    .bind(&reason)
    .bind(ctx.user_id)
    .bind(c.on_behalf)
    .bind(levels)
    .bind(if c.on_behalf { levels } else { 1 })
    .bind(state)
    .fetch_one(&mut *ctx.tx)
    .await?;
    for p in &c.plan {
        sqlx::query(
            "INSERT INTO app.leave_request_days (org_id, request_id, employee_id, work_date, portion, kind, counted, paid) VALUES ($1, $2, $3, $4, $5, $6, $7::float8, $8)",
        )
        .bind(ctx.org_id)
        .bind(id)
        .bind(c.employee)
        .bind(p.date)
        .bind(p.portion.as_str())
        .bind(p.kind.as_str())
        .bind(p.counted)
        .bind(p.paid)
        .execute(&mut *ctx.tx)
        .await?;
    }
    if c.on_behalf {
        let me = ctx.user_id;
        decision(&mut ctx, id, levels, "approve", Some(me), Some("applied by HR")).await?;
        apply(&mut ctx, id).await?;
    }
    let body = request_doc(&mut ctx.tx, id).await?;
    ctx.audit(if c.on_behalf { MANAGE } else { REQUEST }, "leave_request", id, None, Some(body.clone()), Some(&reason)).await?;
    if body["current_approver"] == "manager" {
        let mgr: Option<Uuid> = sqlx::query_scalar(&format!("SELECT u.id FROM app.leave_requests r JOIN app.users u ON u.employee_id = {MANAGER} AND u.state = 'active' WHERE r.id = $1 LIMIT 1"))
            .bind(id)
            .fetch_optional(&mut *ctx.tx)
            .await?;
        if let Some(u) = mgr {
            let payload = json!({ "request_id": id, "from_date": req.from_date, "to_date": c.to, "leave_type": c.t.name, "days": c.days });
            crate::notify::notify(&mut ctx.tx, ctx.org_id, u, "LeaveRequestSubmitted", "manager", &json!({ "request_id": id }), &payload).await?;
        }
    }
    ctx.idempotency_finish(&headers, 201, &body).await?;
    ctx.commit().await?;
    Ok((StatusCode::CREATED, Json(body)).into_response())
}

/// GET /v1/leave/requests — own, raised by me, and (approvers) those in my scope.
pub async fn list(mut ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    let approver = ctx.scope(APPROVE).ok().or_else(|| ctx.scope(MANAGE).ok());
    if approver.is_none() && ctx.scope(REQUEST).is_err() {
        return Err(AppError::forbidden().into());
    }
    let mut qb = QueryBuilder::new(format!("SELECT coalesce(jsonb_agg(doc ORDER BY at DESC), '[]') FROM (SELECT {} AS doc, r.created_at AS at", doc()));
    let as_of = today();
    push_from(&mut qb, as_of);
    qb.push(" JOIN app.leave_requests r ON r.employee_id = e.id JOIN app.leave_types t ON t.id = r.leave_type_id WHERE (r.raised_by = ").push_bind(ctx.user_id);
    if let Some(me) = ctx.employee_id {
        qb.push(" OR r.employee_id = ").push_bind(me);
    }
    let mut mine_only = false;
    let pairs = query_pairs(raw)?;
    if pairs.iter().any(|(k, v)| k == "mine" && v == "true") {
        mine_only = true;
    }
    if let (Some(s), false) = (&approver, mine_only) {
        let em = em_settings(&mut ctx.tx, as_of).await?;
        qb.push(" OR (");
        push_scope(&mut qb, s, Access::View, ctx.employee_id, em.hr_allowed_branch_access, as_of);
        qb.push(")");
    }
    qb.push(")");
    for (k, v) in pairs {
        match k.as_str() {
            "state" => {
                qb.push(" AND r.state::text = ANY(").push_bind(v.split(',').map(str::to_string).collect::<Vec<_>>()).push(")");
            }
            "employee_id" => {
                qb.push(" AND r.employee_id = ").push_bind(v.parse::<Uuid>().map_err(|_| bad_param("employee_id", "Not an id"))?);
            }
            "from" => {
                qb.push(" AND r.to_date >= ").push_bind(v.parse::<NaiveDate>().map_err(|_| bad_param("from", "Use YYYY-MM-DD"))?);
            }
            "to" => {
                qb.push(" AND r.from_date <= ").push_bind(v.parse::<NaiveDate>().map_err(|_| bad_param("to", "Use YYYY-MM-DD"))?);
            }
            "awaiting_me" if v == "true" => {
                let hr = approver.as_ref().is_some_and(hr_level);
                qb.push(format!(" AND r.state IN ('pending', 'escalated') AND CASE WHEN {} THEN {MANAGER} IS NOT DISTINCT FROM ", manager_stage()))
                    .push_bind(ctx.employee_id)
                    .push(" ELSE ")
                    .push_bind(hr)
                    .push(" END AND r.raised_by <> ")
                    .push_bind(ctx.user_id);
                if let Some(me) = ctx.employee_id {
                    qb.push(" AND r.employee_id <> ").push_bind(me);
                }
            }
            "awaiting_me" | "mine" => {}
            _ => return Err(AppError::unprocessable("unknown_field", "Unknown query parameter", format!("`{k}` is not supported")).into()),
        }
    }
    // shortcut: the latest 300, no paging yet.
    qb.push(" ORDER BY r.created_at DESC LIMIT 300) x");
    let items: Value = qb.build_query_scalar().fetch_one(&mut *ctx.tx).await?;
    ctx.commit().await?;
    Ok(Json(json!({ "items": items })))
}

/// (employee, raised_by, state, level, levels, waiting for the manager, manager, from, version)
type ReqRow = (Uuid, Uuid, String, i16, i16, bool, Option<Uuid>, NaiveDate, i32);

async fn lock_request(tx: &mut Tx, id: Uuid) -> ApiResult<ReqRow> {
    let row: Option<ReqRow> = sqlx::query_as(&format!(
        "SELECT r.employee_id, r.raised_by, r.state::text, r.current_level, r.levels, {}, {MANAGER}, r.from_date, r.row_version
         FROM app.leave_requests r WHERE r.id = $1 FOR UPDATE",
        manager_stage()
    ))
    .bind(id)
    .fetch_optional(&mut **tx)
    .await?;
    row.ok_or_else(|| AppError::not_found().into())
}

async fn visible(ctx: &mut Ctx, employee: Uuid, raised_by: Uuid) -> ApiResult<bool> {
    if ctx.employee_id == Some(employee) || ctx.user_id == raised_by {
        return Ok(true);
    }
    let em = em_settings(&mut ctx.tx, today()).await?;
    Ok(allowed(ctx, employee, APPROVE, Access::View, &em).await? || allowed(ctx, employee, MANAGE, Access::View, &em).await?)
}

pub async fn get(mut ctx: Ctx, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    let (employee, raised_by, ..) = lock_request(&mut ctx.tx, id).await?;
    if !visible(&mut ctx, employee, raised_by).await? {
        return Err(AppError::not_found().into());
    }
    let d = request_doc(&mut ctx.tx, id).await?;
    ctx.commit().await?;
    Ok(Json(d))
}

#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct Note {
    reason: Option<String>,
}

async fn decide(mut ctx: Ctx, id: Uuid, headers: HeaderMap, raw: Value, approve: bool) -> ApiResult<Response> {
    let scope = ctx.scope(APPROVE)?;
    let body: Note = if raw.is_null() { Note::default() } else { parse(raw)? };
    let (employee, raised_by, state, level, levels, manager_stage, manager, from, version) = lock_request(&mut ctx.tx, id).await?;
    let em = em_settings(&mut ctx.tx, today()).await?;
    if !allowed(&mut ctx, employee, APPROVE, Access::View, &em).await? {
        return Err(AppError::not_found().into());
    }
    if state != "pending" && state != "escalated" {
        return Err(AppError::conflict("not_pending", "Already decided", format!("This request is {state}")).into());
    }
    if if_match(&headers)? != version {
        return Err(stale(version));
    }
    if raised_by == ctx.user_id || ctx.employee_id == Some(employee) {
        return Err(AppError::new(403, "cannot_decide_own_request", "Not your own request", "Someone else must decide a request you raised or that is yours").into());
    }
    let mine = if manager_stage { ctx.employee_id.is_some() && ctx.employee_id == manager } else { hr_level(&scope) };
    if !mine {
        return Err(AppError::new(403, "wrong_approver", "Not your turn", if manager_stage { "The reporting manager decides this request first" } else { "HR decides this request" }).into());
    }
    let mut reason = body.reason.map(|r| r.trim().to_string()).filter(|r| !r.is_empty());
    let me = ctx.user_id;
    if approve {
        if let Some(l) = crate::periods::lock_on(&mut ctx.tx, employee, from).await? {
            return Err(crate::periods::date_locked(l, from));
        }
        decision(&mut ctx, id, level, "approve", Some(me), reason.as_deref()).await?;
        if manager_stage && level < levels {
            set_state(&mut ctx, id, "pending", level + 1).await?;
        } else {
            check_still_fits(&mut ctx, id).await?;
            set_state(&mut ctx, id, "approved", level).await?;
            apply(&mut ctx, id).await?;
        }
    } else {
        let r = need_reason(reason)?;
        decision(&mut ctx, id, level, "reject", Some(me), Some(&r)).await?;
        reason = Some(r);
        set_state(&mut ctx, id, "rejected", level).await?;
    }
    let d = request_doc(&mut ctx.tx, id).await?;
    ctx.audit(APPROVE, "leave_request", id, Some(json!({ "state": state, "level": level })), Some(json!({ "state": d["state"], "level": d["level"] })), reason.as_deref()).await?;
    notify_employee(&mut ctx, employee, id, &d).await?;
    ctx.commit().await?;
    Ok(Json(d).into_response())
}

/// The balance may have changed since the request was raised (another approval, an adjustment).
async fn check_still_fits(ctx: &mut Ctx, id: Uuid) -> ApiResult<()> {
    let (employee, t, days, from): (Uuid, Uuid, f64, NaiveDate) = sqlx::query_as("SELECT employee_id, leave_type_id, days::float8, from_date FROM app.leave_requests WHERE id = $1").bind(id).fetch_one(&mut *ctx.tx).await?;
    let lt = load_type(&mut ctx.tx, t).await?.ok_or_else(AppError::not_found)?;
    if !lt.paid {
        return Ok(());
    }
    let year = rules::leave_year(from, year_start_month(&mut ctx.tx, from).await?);
    let a = balance(&mut ctx.tx, employee, t, year).await? - pending(&mut ctx.tx, employee, t, year, Some(id)).await?;
    if a - days < -lt.negative_allowed - 1e-9 {
        return Err(refuse("insufficient_balance", "Not enough leave", format!("Only {a} days of {} are available now; this needs {days}", lt.name)));
    }
    Ok(())
}

async fn notify_employee(ctx: &mut Ctx, employee: Uuid, id: Uuid, d: &Value) -> ApiResult<()> {
    if !["approved", "rejected", "cancelled"].contains(&d["state"].as_str().unwrap_or("")) {
        return Ok(());
    }
    let user: Option<Uuid> = sqlx::query_scalar("SELECT id FROM app.users WHERE employee_id = $1 AND state = 'active' LIMIT 1").bind(employee).fetch_optional(&mut *ctx.tx).await?;
    if let Some(u) = user {
        let event = match d["state"].as_str() {
            Some("approved") => "LeaveApproved",
            Some("rejected") => "LeaveRejected",
            _ => "LeaveCancelled",
        };
        let payload = json!({ "request_id": id, "from_date": d["from_date"], "to_date": d["to_date"], "leave_type": d["leave_type"]["name"] });
        crate::notify::notify(&mut ctx.tx, ctx.org_id, u, event, "employee", &json!({ "request_id": id, "state": d["state"] }), &payload).await?;
    }
    Ok(())
}

pub async fn approve(ctx: Ctx, Path(id): Path<Uuid>, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    decide(ctx, id, headers, raw, true).await
}
pub async fn reject(ctx: Ctx, Path(id): Path<Uuid>, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    decide(ctx, id, headers, raw, false).await
}

/// POST /v1/leave/requests/{id}/withdraw — the employee or whoever raised it, while not decided.
pub async fn withdraw(mut ctx: Ctx, Path(id): Path<Uuid>, headers: HeaderMap) -> ApiResult<Response> {
    let (employee, raised_by, state, level, .., version) = lock_request(&mut ctx.tx, id).await?;
    if raised_by != ctx.user_id && ctx.employee_id != Some(employee) {
        return Err(if visible(&mut ctx, employee, raised_by).await? { AppError::forbidden() } else { AppError::not_found() }.into());
    }
    if state != "pending" && state != "escalated" {
        return Err(AppError::conflict("not_pending", "Already decided", format!("This request is {state}")).into());
    }
    if if_match(&headers)? != version {
        return Err(stale(version));
    }
    set_state(&mut ctx, id, "withdrawn", level).await?;
    ctx.audit(REQUEST, "leave_request", id, Some(json!({ "state": state })), Some(json!({ "state": "withdrawn" })), None).await?;
    let d = request_doc(&mut ctx.tx, id).await?;
    ctx.commit().await?;
    Ok(Json(d).into_response())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Reason {
    reason: Option<String>,
}

/// POST /v1/leave/requests/{id}/cancel — approved leave: by the employee before it starts, by HR any time
/// before the period locks. The balance gets the days back and the days are recalculated.
pub async fn cancel(mut ctx: Ctx, Path(id): Path<Uuid>, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    let reason = need_reason(parse::<Reason>(raw)?.reason)?;
    let (employee, raised_by, state, .., from, version) = lock_request(&mut ctx.tx, id).await?;
    let own = ctx.employee_id == Some(employee) && ctx.has(REQUEST);
    let hr = {
        let em = em_settings(&mut ctx.tx, today()).await?;
        ctx.has(MANAGE) && allowed(&mut ctx, employee, MANAGE, Access::Edit, &em).await?
    };
    if !own && !hr {
        return Err(if visible(&mut ctx, employee, raised_by).await? { AppError::forbidden() } else { AppError::not_found() }.into());
    }
    if state != "approved" {
        return Err(AppError::conflict("not_approved", "Not approved", format!("Only approved leave can be cancelled; this request is {state}. Withdraw it instead.")).into());
    }
    if !hr && from <= today() {
        return Err(refuse("already_started", "Already started", "Leave that has started can only be cancelled by HR"));
    }
    if let Some(l) = crate::periods::lock_on(&mut ctx.tx, employee, from).await? {
        return Err(crate::periods::date_locked(l, from));
    }
    if if_match(&headers)? != version {
        return Err(stale(version));
    }
    sqlx::query("UPDATE app.leave_requests SET state = 'cancelled', cancelled_by = $2, cancelled_at = now(), cancel_reason = $3, row_version = row_version + 1 WHERE id = $1")
        .bind(id)
        .bind(ctx.user_id)
        .bind(&reason)
        .execute(&mut *ctx.tx)
        .await?;
    // The debit comes back as it was posted.
    sqlx::query(
        "INSERT INTO app.leave_ledger (org_id, employee_id, leave_type_id, leave_year, kind, days, request_id, note, created_by)
         SELECT org_id, employee_id, leave_type_id, leave_year, 'reversal', -sum(days), request_id, $2, $3 FROM app.leave_ledger
         WHERE request_id = $1 GROUP BY org_id, employee_id, leave_type_id, leave_year, request_id HAVING sum(days) <> 0",
    )
    .bind(id)
    .bind(&reason)
    .bind(ctx.user_id)
    .execute(&mut *ctx.tx)
    .await?;
    recalc(&mut ctx, id, "leave cancelled").await?;
    ctx.audit(if hr { MANAGE } else { REQUEST }, "leave_request", id, Some(json!({ "state": "approved" })), Some(json!({ "state": "cancelled" })), Some(&reason)).await?;
    let d = request_doc(&mut ctx.tx, id).await?;
    if hr && ctx.employee_id != Some(employee) {
        notify_employee(&mut ctx, employee, id, &d).await?;
    }
    ctx.commit().await?;
    Ok(Json(d).into_response())
}

/// LM-13: requests left pending for N days are escalated to HR, or approved / rejected automatically (run nightly).
pub(crate) async fn sweep(s: &AppState, org: Uuid) -> ApiResult<i32> {
    let mut ctx = Ctx::system(&s.pool, org).await?;
    let open: Vec<(Uuid, Uuid, NaiveDate, i16, chrono::DateTime<chrono::Utc>)> =
        sqlx::query_as("SELECT id, employee_id, from_date, levels, created_at FROM app.leave_requests WHERE state = 'pending' ORDER BY created_at").fetch_all(&mut *ctx.tx).await?;
    let now: chrono::DateTime<chrono::Utc> = sqlx::query_scalar("SELECT now()").fetch_one(&mut *ctx.tx).await?;
    let mut n = 0;
    for (id, employee, date, levels, created) in open {
        let st = crate::policies::settings_for(&mut ctx.tx, employee, date).await?;
        if now < created + Duration::days(st.leave_no_action_days as i64) {
            continue;
        }
        match st.leave_no_action {
            NoAction::Escalate => {
                decision(&mut ctx, id, levels, "escalate", None, Some("LM-13")).await?;
                set_state(&mut ctx, id, "escalated", levels).await?;
            }
            NoAction::AutoApprove => {
                if check_still_fits(&mut ctx, id).await.is_err() {
                    continue;
                }
                decision(&mut ctx, id, levels, "auto_approve", None, Some("LM-13")).await?;
                set_state(&mut ctx, id, "approved", levels).await?;
                apply(&mut ctx, id).await?;
            }
            NoAction::AutoReject => {
                decision(&mut ctx, id, levels, "auto_reject", None, Some("LM-13")).await?;
                set_state(&mut ctx, id, "auto_rejected", levels).await?;
            }
        }
        n += 1;
    }
    ctx.commit().await?;
    Ok(n)
}

// ---------- Balances and the ledger ----------

fn date_param(k: &str, v: &str) -> ApiResult<NaiveDate> {
    v.parse::<NaiveDate>().map_err(|_| bad_param(k, "Use YYYY-MM-DD").into())
}

/// Per employee and type for the leave year: opening (carried in), credited, taken, adjusted, closed at year end,
/// balance, and days asked for and not decided yet. Unpaid types show only days taken.
const BALANCES: &str = "WITH l AS (
    SELECT employee_id, leave_type_id, sum(days) AS balance,
           coalesce(sum(days) FILTER (WHERE kind IN ('carry_in', 'opening')), 0) AS opening,
           coalesce(sum(days) FILTER (WHERE kind IN ('grant', 'accrual', 'joiner')), 0) AS credited,
           coalesce(-sum(days) FILTER (WHERE kind IN ('debit', 'reversal')), 0) AS taken,
           coalesce(sum(days) FILTER (WHERE kind = 'adjustment'), 0) AS adjusted,
           coalesce(-sum(days) FILTER (WHERE kind IN ('carry_out', 'lapse', 'encash')), 0) AS closed
    FROM app.leave_ledger WHERE employee_id = ANY($1) AND leave_year = $2 GROUP BY 1, 2),
  q AS (
    SELECT r.employee_id, r.leave_type_id,
           coalesce(sum(r.days) FILTER (WHERE r.state IN ('pending', 'escalated')), 0) AS pending,
           coalesce(sum((SELECT sum(d.counted) FROM app.leave_request_days d WHERE d.request_id = r.id)) FILTER (WHERE r.state = 'approved'), 0) AS unpaid_taken
    FROM app.leave_requests r WHERE r.employee_id = ANY($1) AND r.from_date >= $2 AND r.from_date < ($2 + interval '1 year') GROUP BY 1, 2)
  SELECT coalesce(l.employee_id, q.employee_id) AS employee_id, coalesce(l.leave_type_id, q.leave_type_id) AS leave_type_id,
         jsonb_build_object('opening', coalesce(l.opening, 0)::float8, 'credited', coalesce(l.credited, 0)::float8,
           'taken', CASE WHEN t.paid THEN coalesce(l.taken, 0) ELSE coalesce(q.unpaid_taken, 0) END::float8,
           'adjusted', coalesce(l.adjusted, 0)::float8, 'closed', coalesce(l.closed, 0)::float8, 'balance', coalesce(l.balance, 0)::float8,
           'pending', coalesce(q.pending, 0)::float8) AS b
  FROM l FULL JOIN q ON q.employee_id = l.employee_id AND q.leave_type_id = l.leave_type_id
  JOIN app.leave_types t ON t.id = coalesce(l.leave_type_id, q.leave_type_id)";

async fn balances_of(tx: &mut Tx, employees: &[Uuid], year: NaiveDate) -> ApiResult<HashMap<Uuid, serde_json::Map<String, Value>>> {
    let rows: Vec<(Uuid, Uuid, Value)> = sqlx::query_as(BALANCES).bind(employees).bind(year).fetch_all(&mut **tx).await?;
    let mut out: HashMap<Uuid, serde_json::Map<String, Value>> = HashMap::new();
    for (e, t, b) in rows {
        out.entry(e).or_default().insert(t.to_string(), b);
    }
    Ok(out)
}

fn year_json(year: NaiveDate) -> Value {
    json!({ "start": year, "end": rules::add_months(year, 12) - Duration::days(1) })
}

/// GET /v1/leave/me/balances — my balances this leave year (or the one holding `as_of`), for the types open to me.
pub async fn my_balances(mut ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    ctx.scope(REQUEST)?;
    let me = ctx.employee_id.ok_or_else(AppError::forbidden)?;
    let mut as_of = today();
    for (k, v) in query_pairs(raw)? {
        match k.as_str() {
            "as_of" => as_of = date_param("as_of", &v)?,
            _ => return Err(AppError::unprocessable("unknown_field", "Unknown query parameter", format!("`{k}` is not supported")).into()),
        }
    }
    let year = rules::leave_year(as_of, year_start_month(&mut ctx.tx, as_of).await?);
    let emp = employment(&mut ctx.tx, me, today().max(year).min(rules::add_months(year, 12) - Duration::days(1))).await?;
    let mut bal = balances_of(&mut ctx.tx, &[me], year).await?.remove(&me).unwrap_or_default();
    let mut items = Vec::new();
    for t in active_types(&mut ctx.tx).await? {
        let has = bal.contains_key(&t.id.to_string());
        if !has && !emp.as_ref().is_some_and(|e| eligible(&t, e, as_of)) {
            continue;
        }
        let b = bal.remove(&t.id.to_string()).unwrap_or_else(|| json!({ "opening": 0.0, "credited": 0.0, "taken": 0.0, "adjusted": 0.0, "closed": 0.0, "balance": 0.0, "pending": 0.0 }));
        let available = t.paid.then(|| b["balance"].as_f64().unwrap_or(0.0) - b["pending"].as_f64().unwrap_or(0.0));
        items.push(json!({ "leave_type": { "id": t.id, "code": t.code, "name": t.name, "paid": t.paid, "half_day": t.half_day,
            "credit_method": t.credit_method, "credit_days": t.credit_days, "min_notice_days": t.min_notice_days, "back_date_days": t.back_date_days,
            "max_consecutive_days": t.max_consecutive_days, "negative_allowed": t.negative_allowed }, "balance": b, "available": available }));
    }
    ctx.commit().await?;
    Ok(Json(json!({ "leave_year": year_json(year), "items": items })))
}

/// GET /v1/leave/balances — balances of the employees in my scope (approvers and HR), one row per employee.
pub async fn balances(mut ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    let scope = ctx.scope(MANAGE).or_else(|_| ctx.scope(APPROVE))?;
    let (mut as_of, mut q, mut employee, mut branch) = (today(), None, None, None);
    for (k, v) in query_pairs(raw)? {
        match k.as_str() {
            "as_of" => as_of = date_param("as_of", &v)?,
            "q" => q = Some(format!("%{}%", v.trim().to_lowercase())),
            "employee_id" => employee = Some(v.parse::<Uuid>().map_err(|_| bad_param("employee_id", "Not an id"))?),
            "branch_id" => branch = Some(v.parse::<Uuid>().map_err(|_| bad_param("branch_id", "Not an id"))?),
            _ => return Err(AppError::unprocessable("unknown_field", "Unknown query parameter", format!("`{k}` is not supported")).into()),
        }
    }
    let year = rules::leave_year(as_of, year_start_month(&mut ctx.tx, as_of).await?);
    let em = em_settings(&mut ctx.tx, today()).await?;
    let mut qb = QueryBuilder::new(
        "SELECT jsonb_build_object('id', e.id, 'employee_code', e.employee_code, 'full_name', e.full_name,
           'branch', (SELECT jsonb_build_object('id', b.id, 'short_code', b.short_code, 'name', b.name) FROM app.branches b WHERE b.id = jv.master_branch_id))",
    );
    push_from(&mut qb, today());
    qb.push(" WHERE e.is_current AND ");
    push_scope(&mut qb, &scope, Access::View, ctx.employee_id, em.hr_allowed_branch_access, today());
    if let Some(q) = q {
        qb.push(" AND (lower(e.full_name) LIKE ").push_bind(q.clone()).push(" OR lower(e.employee_code) LIKE ").push_bind(q).push(")");
    }
    if let Some(e) = employee {
        qb.push(" AND e.id = ").push_bind(e);
    }
    if let Some(b) = branch {
        qb.push(" AND jv.master_branch_id = ").push_bind(b);
    }
    qb.push(" ORDER BY e.employee_code LIMIT 1000");
    let people: Vec<Value> = qb.build_query_scalar().fetch_all(&mut *ctx.tx).await?;
    let ids: Vec<Uuid> = people.iter().filter_map(|p| p["id"].as_str()?.parse().ok()).collect();
    let mut bal = balances_of(&mut ctx.tx, &ids, year).await?;
    let items: Vec<Value> = people
        .into_iter()
        .map(|mut p| {
            let id: Uuid = p["id"].as_str().and_then(|x| x.parse().ok()).unwrap_or_default();
            p["balances"] = Value::Object(bal.remove(&id).unwrap_or_default());
            p
        })
        .collect();
    let types: Value = sqlx::query_scalar("SELECT coalesce(jsonb_agg(jsonb_build_object('id', id, 'code', code, 'name', name, 'paid', paid, 'state', state) ORDER BY code), '[]') FROM app.leave_types")
        .fetch_one(&mut *ctx.tx)
        .await?;
    ctx.commit().await?;
    Ok(Json(json!({ "leave_year": year_json(year), "types": types, "items": items })))
}

/// GET /v1/leave/ledger?employee_id=&leave_type_id=&as_of= — every entry behind a balance.
pub async fn ledger_list(mut ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    let (mut employee, mut t, mut as_of) = (ctx.employee_id, None, today());
    for (k, v) in query_pairs(raw)? {
        match k.as_str() {
            "employee_id" => employee = Some(v.parse::<Uuid>().map_err(|_| bad_param("employee_id", "Not an id"))?),
            "leave_type_id" => t = Some(v.parse::<Uuid>().map_err(|_| bad_param("leave_type_id", "Not an id"))?),
            "as_of" => as_of = date_param("as_of", &v)?,
            _ => return Err(AppError::unprocessable("unknown_field", "Unknown query parameter", format!("`{k}` is not supported")).into()),
        }
    }
    let employee = employee.ok_or_else(|| AppError::validation(vec![FieldError::new("employee_id", "required", "Choose the employee")]))?;
    if ctx.employee_id != Some(employee) && !visible(&mut ctx, employee, Uuid::nil()).await? {
        return Err(AppError::not_found().into());
    }
    let year = rules::leave_year(as_of, year_start_month(&mut ctx.tx, as_of).await?);
    let items: Value = sqlx::query_scalar(
        "SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'leave_type', jsonb_build_object('id', t.id, 'code', t.code, 'name', t.name),
            'kind', l.kind, 'days', l.days::float8, 'period', l.period, 'request_id', l.request_id, 'encash_rate', l.encash_rate::float8, 'note', l.note,
            'created_at', l.created_at) ORDER BY l.created_at, l.id), '[]')
         FROM app.leave_ledger l JOIN app.leave_types t ON t.id = l.leave_type_id
         WHERE l.employee_id = $1 AND l.leave_year = $2 AND ($3::uuid IS NULL OR l.leave_type_id = $3)",
    )
    .bind(employee)
    .bind(year)
    .bind(t)
    .fetch_one(&mut *ctx.tx)
    .await?;
    ctx.commit().await?;
    Ok(Json(json!({ "leave_year": year_json(year), "items": items })))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Adjust {
    employee_id: Uuid,
    leave_type_id: Uuid,
    days: f64,
    /// adjustment (default) or opening (a balance brought over from before this system).
    kind: Option<String>,
    note: Option<String>,
    as_of: Option<NaiveDate>,
}

/// POST /v1/leave/adjustments — HR adds or takes off days, with a reason.
pub async fn adjust(mut ctx: Ctx, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    ctx.scope(MANAGE)?;
    if let Some((s, b)) = ctx.idempotency_begin(&headers, "POST /v1/leave/adjustments", &raw).await? {
        return Ok((StatusCode::from_u16(s).unwrap_or(StatusCode::OK), Json(b)).into_response());
    }
    let a: Adjust = parse(raw)?;
    let note = a.note.map(|n| n.trim().to_string()).filter(|n| !n.is_empty()).ok_or_else(|| AppError::validation(vec![FieldError::new("note", "required", "Say why the balance changes")]))?;
    let kind = a.kind.unwrap_or_else(|| "adjustment".into());
    let mut errs = Vec::new();
    if kind != "adjustment" && kind != "opening" {
        errs.push(FieldError::new("kind", "invalid_value", "An adjustment or an opening balance"));
    }
    if a.days == 0.0 || a.days.abs() > 365.0 || !half_steps(a.days) {
        errs.push(FieldError::new("days", "invalid_value", "Days to add (or take off, below zero), in half days"));
    }
    if !errs.is_empty() {
        return Err(AppError::validation(errs).into());
    }
    let em = em_settings(&mut ctx.tx, today()).await?;
    if !allowed(&mut ctx, a.employee_id, MANAGE, Access::Edit, &em).await? {
        return Err(AppError::not_found().into());
    }
    let t = load_type(&mut ctx.tx, a.leave_type_id).await?.ok_or_else(|| AppError::validation(vec![FieldError::new("leave_type_id", "not_found", "Choose a leave type")]))?;
    if !t.paid {
        return Err(refuse("unpaid_type", "No balance to adjust", format!("{} is unpaid and has no balance", t.name)));
    }
    let as_of = a.as_of.unwrap_or_else(today);
    let year = rules::leave_year(as_of, year_start_month(&mut ctx.tx, as_of).await?);
    ledger(&mut ctx, a.employee_id, t.id, year, &kind, a.days, None, None, None, Some(&note)).await?;
    let b = balance(&mut ctx.tx, a.employee_id, t.id, year).await?;
    let body = json!({ "employee_id": a.employee_id, "leave_type_id": t.id, "kind": kind, "days": a.days, "balance": b, "leave_year": year_json(year) });
    ctx.audit(MANAGE, "employee", a.employee_id, None, Some(json!({ "leave_adjustment": body })), Some(&note)).await?;
    ctx.idempotency_finish(&headers, 201, &body).await?;
    ctx.commit().await?;
    Ok((StatusCode::CREATED, Json(body)).into_response())
}

// ---------- Credits (LM-02–05), joiners (LM-04) and year end (LM-06) ----------

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct JoinerChoice {
    month_rule: String,
    year_rule: String,
}

/// GET /v1/leave/employees/{id}/joiner-credit — what was chosen, and whether the employee joined mid-period.
pub async fn joiner_get(mut ctx: Ctx, Path(id): Path<Uuid>) -> ApiResult<Json<Value>> {
    ctx.scope(MANAGE)?;
    let em = em_settings(&mut ctx.tx, today()).await?;
    if !allowed(&mut ctx, id, MANAGE, Access::View, &em).await? {
        return Err(AppError::not_found().into());
    }
    let choice: Option<(String, String)> =
        sqlx::query_as("SELECT month_rule::text, year_rule::text FROM app.leave_joiner_choices WHERE employee_id = $1").bind(id).fetch_optional(&mut *ctx.tx).await?;
    let joined: Option<NaiveDate> = sqlx::query_scalar("SELECT max(joining_date) FROM app.employment_periods WHERE employee_id = $1").bind(id).fetch_one(&mut *ctx.tx).await?;
    let types = active_types(&mut ctx.tx).await?.into_iter().filter(|t| t.credit_method != "none").map(|t| json!({ "code": t.code, "name": t.name, "credit_method": t.credit_method, "credit_days": t.credit_days, "joiner_rule": t.joiner_rule })).collect::<Vec<_>>();
    ctx.commit().await?;
    Ok(Json(json!({ "joining_date": joined, "month_rule": choice.as_ref().map(|c| &c.0), "year_rule": choice.as_ref().map(|c| &c.1), "types": types })))
}

/// PUT /v1/leave/employees/{id}/joiner-credit — the Add employee pop-up: credit for the joining month and the
/// joining year (full / pro-rated / none). Credits already due are posted at once.
pub async fn joiner_put(mut ctx: Ctx, Path(id): Path<Uuid>, Body(raw): Body) -> ApiResult<Json<Value>> {
    ctx.scope(MANAGE)?;
    let c: JoinerChoice = parse(raw)?;
    let ok = |r: &str| ["prorated", "full", "none"].contains(&r);
    let mut errs = Vec::new();
    if !ok(&c.month_rule) {
        errs.push(FieldError::new("month_rule", "invalid_value", "Full, pro-rated or none"));
    }
    if !ok(&c.year_rule) {
        errs.push(FieldError::new("year_rule", "invalid_value", "Full, pro-rated or none"));
    }
    if !errs.is_empty() {
        return Err(AppError::validation(errs).into());
    }
    let em = em_settings(&mut ctx.tx, today()).await?;
    if !allowed(&mut ctx, id, MANAGE, Access::Edit, &em).await? {
        return Err(AppError::not_found().into());
    }
    sqlx::query(
        "INSERT INTO app.leave_joiner_choices (org_id, employee_id, month_rule, year_rule, decided_by) VALUES ($1, $2, $3::app.leave_joiner_rule, $4::app.leave_joiner_rule, $5)
         ON CONFLICT (org_id, employee_id) DO UPDATE SET month_rule = excluded.month_rule, year_rule = excluded.year_rule, decided_by = excluded.decided_by, decided_at = now()",
    )
    .bind(ctx.org_id)
    .bind(id)
    .bind(&c.month_rule)
    .bind(&c.year_rule)
    .bind(ctx.user_id)
    .execute(&mut *ctx.tx)
    .await?;
    ctx.audit(MANAGE, "employee", id, None, Some(json!({ "leave_joiner_credit": { "month_rule": c.month_rule, "year_rule": c.year_rule } })), None).await?;
    let types = active_types(&mut ctx.tx).await?;
    let start_month = year_start_month(&mut ctx.tx, today()).await?;
    let posted = credit_employee(&mut ctx, id, today(), start_month, &types).await?;
    ctx.commit().await?;
    Ok(Json(json!({ "month_rule": c.month_rule, "year_rule": c.year_rule, "credits_posted": posted })))
}

/// Posts every credit due to one employee up to `as_of` in that leave year. Each period is credited once.
async fn credit_employee(ctx: &mut Ctx, employee: Uuid, as_of: NaiveDate, start_month: u32, types: &[Lt]) -> ApiResult<usize> {
    let Some(emp) = employment(&mut ctx.tx, employee, as_of).await? else { return Ok(0) };
    let choice: Option<(String, String)> =
        sqlx::query_as("SELECT month_rule::text, year_rule::text FROM app.leave_joiner_choices WHERE employee_id = $1").bind(employee).fetch_optional(&mut *ctx.tx).await?;
    let year = rules::leave_year(as_of, start_month);
    // Periods already credited, read once, so a nightly run over everyone stays a few queries per person.
    let done: HashSet<(Uuid, NaiveDate)> = sqlx::query_as::<_, (Uuid, NaiveDate)>(
        "SELECT leave_type_id, period FROM app.leave_ledger WHERE employee_id = $1 AND leave_year = $2 AND kind IN ('grant', 'accrual') AND period IS NOT NULL",
    )
    .bind(employee)
    .bind(year)
    .fetch_all(&mut *ctx.tx)
    .await?
    .into_iter()
    .collect();
    let mut posted = 0;
    for t in types {
        let method: CreditMethod = enum_of(&t.credit_method);
        if method == CreditMethod::None || !eligible(t, &emp, as_of) {
            continue;
        }
        let default_rule: JoinerRule = enum_of(&t.joiner_rule);
        let month_rule = choice.as_ref().map_or(default_rule, |c| enum_of(&c.0));
        let year_rule = choice.as_ref().map_or(default_rule, |c| enum_of(&c.1));
        // The balance matters only for a cap or a lapse each period; read it once and keep it current as entries post.
        let mut bal = if t.max_balance.is_some() || t.lapse_each_period { Some(balance(&mut ctx.tx, employee, t.id, year).await?) } else { None };
        for (ps, pe) in rules::periods(method, year) {
            let due = if method == CreditMethod::YearlyGrant || (t.credit_at_start && method != CreditMethod::DaysWorked) { ps } else { pe };
            if due > as_of {
                break;
            }
            if pe >= emp.joined && !done.contains(&(t.id, ps)) {
                let (kind, amount) = match method {
                    CreditMethod::YearlyGrant => ("grant", rules::period_credit(t.credit_days, (ps, pe), emp.joined, emp.left, year_rule)),
                    CreditMethod::DaysWorked => {
                        let worked: f64 = sqlx::query_scalar(
                            "SELECT coalesce(sum(CASE status WHEN 'present' THEN 1 WHEN 'half_day' THEN 0.5 ELSE 0 END), 0)::float8
                             FROM app.day_results WHERE employee_id = $1 AND is_current AND work_date BETWEEN $2 AND $3",
                        )
                        .bind(employee)
                        .bind(year)
                        .bind(pe)
                        .fetch_one(&mut *ctx.tx)
                        .await?;
                        let so_far: f64 = sqlx::query_scalar(
                            "SELECT coalesce(sum(days), 0)::float8 FROM app.leave_ledger WHERE employee_id = $1 AND leave_type_id = $2 AND leave_year = $3 AND kind = 'accrual'",
                        )
                        .bind(employee)
                        .bind(t.id)
                        .bind(year)
                        .fetch_one(&mut *ctx.tx)
                        .await?;
                        ("accrual", rules::earned(worked, t.days_worked_per_credit.unwrap_or(0) as u32, t.credit_days) - so_far)
                    }
                    _ => ("accrual", rules::period_credit(t.credit_days, (ps, pe), emp.joined, emp.left, month_rule)),
                };
                if amount > 0.0 {
                    let amount = rules::capped(amount, bal.unwrap_or(0.0), t.max_balance);
                    let note = if emp.joined > ps { Some("joined in this period") } else { None };
                    if amount > 0.0 && ledger(ctx, employee, t.id, year, kind, amount, Some(ps), None, None, note).await? {
                        posted += 1;
                        if let Some(b) = bal.as_mut() {
                            *b += amount;
                        }
                    }
                }
            }
            // LM-06a: what is left of the period's days lapses once its last day has passed.
            if t.lapse_each_period && pe < as_of && pe >= emp.joined {
                let left = bal.unwrap_or(0.0);
                if left > 0.0 && ledger(ctx, employee, t.id, year, "lapse", -left, Some(pe), None, None, Some("unused at the end of the period")).await? {
                    posted += 1;
                    bal = Some(0.0);
                }
            }
        }
    }
    // LM-06b: leave paid out every week, month or quarter: once a period has ended, what is left is encashed
    // (up to the cap), and the year end then has only the last period's days to settle.
    for t in types.iter().filter(|t| t.year_end == "encash" && t.encash_frequency != "yearly") {
        if !eligible(t, &emp, as_of) {
            continue;
        }
        let done: HashSet<NaiveDate> = sqlx::query_scalar(
            "SELECT period FROM app.leave_ledger WHERE employee_id = $1 AND leave_type_id = $2 AND leave_year = $3 AND kind = 'encash' AND period IS NOT NULL",
        )
        .bind(employee)
        .bind(t.id)
        .bind(year)
        .fetch_all(&mut *ctx.tx)
        .await?
        .into_iter()
        .collect();
        for (ps, pe) in rules::encash_periods(&t.encash_frequency, year) {
            if pe >= as_of {
                break;
            }
            if pe < emp.joined || done.contains(&ps) {
                continue;
            }
            let left = balance(&mut ctx.tx, employee, t.id, year).await?;
            let amount = t.encash_max.map_or(left, |m| m.min(left));
            if amount > 0.0 && ledger(ctx, employee, t.id, year, "encash", -amount, Some(ps), None, Some(t.encash_rate), Some("paid by payroll")).await? {
                posted += 1;
            }
        }
    }
    Ok(posted)
}

/// LM-06 for the leave year before the one holding `as_of`: carry forward, encash and lapse, once per type.
async fn year_end_employee(ctx: &mut Ctx, employee: Uuid, as_of: NaiveDate, start_month: u32) -> ApiResult<usize> {
    let year = rules::leave_year(as_of, start_month);
    let prev = rules::add_months(year, -12);
    let rows: Vec<(Uuid, f64, String, Option<f64>, Option<f64>, f64, bool)> = sqlx::query_as(
        "SELECT l.leave_type_id, sum(l.days)::float8, t.year_end::text, t.carry_max::float8, t.encash_max::float8, t.encash_rate::float8,
                bool_or(l.kind IN ('carry_out', 'lapse', 'encash') AND l.period = $2)
         FROM app.leave_ledger l JOIN app.leave_types t ON t.id = l.leave_type_id
         WHERE l.employee_id = $1 AND l.leave_year = $2 GROUP BY l.leave_type_id, t.year_end, t.carry_max, t.encash_max, t.encash_rate",
    )
    .bind(employee)
    .bind(prev)
    .fetch_all(&mut *ctx.tx)
    .await?;
    let mut n = 0;
    for (t, bal, rule, carry_max, encash_max, rate, done) in rows {
        if done || bal == 0.0 {
            continue;
        }
        let r = rules::year_end(bal, enum_of::<YearEndRule>(&rule), carry_max, encash_max);
        if r.carry != 0.0 {
            ledger(ctx, employee, t, prev, "carry_out", -r.carry, Some(prev), None, None, None).await?;
            ledger(ctx, employee, t, year, "carry_in", r.carry, Some(prev), None, None, None).await?;
        }
        if r.encash > 0.0 {
            ledger(ctx, employee, t, prev, "encash", -r.encash, Some(prev), None, Some(rate), Some("paid by payroll")).await?;
        }
        if r.lapse > 0.0 {
            ledger(ctx, employee, t, prev, "lapse", -r.lapse, Some(prev), None, None, None).await?;
        }
        n += 1;
    }
    Ok(n)
}

/// J5 (nightly): for every current employee, finish last year's credits and year end once the new leave year
/// has begun, then post this year's credits due so far.
pub(crate) async fn run_credits(s: &AppState, org: Uuid, only: Option<Uuid>) -> ApiResult<usize> {
    let mut ctx = Ctx::system(&s.pool, org).await?;
    let as_of = today();
    let types = active_types(&mut ctx.tx).await?;
    if types.is_empty() {
        ctx.commit().await?;
        return Ok(0);
    }
    let start_month = year_start_month(&mut ctx.tx, as_of).await?;
    let year = rules::leave_year(as_of, start_month);
    let ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT DISTINCT employee_id FROM app.employee_job_versions WHERE state = 'active' AND valid && daterange($1, $2, '[]') AND ($3::uuid IS NULL OR employee_id = $3)",
    )
    .bind(rules::add_months(year, -12))
    .bind(as_of)
    .bind(only)
    .fetch_all(&mut *ctx.tx)
    .await?;
    let mut n = 0;
    // Last year's final credits and year end run in the first weeks of the new leave year (each runs once).
    // shortcut: a job missed for longer than that leaves the year end undone; HR can adjust by hand.
    let closing = as_of < year + Duration::days(45);
    for e in ids {
        if closing {
            n += credit_employee(&mut ctx, e, year - Duration::days(1), start_month, &types).await?;
            n += year_end_employee(&mut ctx, e, as_of, start_month).await?;
        }
        n += credit_employee(&mut ctx, e, as_of, start_month, &types).await?;
    }
    ctx.commit().await?;
    Ok(n)
}

/// POST /v1/leave/credits/run — HR runs the nightly credits now (after setting up types or changing a rule).
pub async fn credits_run(ctx: Ctx, axum::extract::State(s): axum::extract::State<AppState>) -> ApiResult<Json<Value>> {
    ctx.scope(MANAGE)?;
    let org = ctx.org_id;
    ctx.commit().await?;
    // A first run can catch up months for everyone, longer than a page waits; it runs on in the background.
    tokio::spawn(async move {
        match run_credits(&s, org, None).await {
            Ok(n) => tracing::info!(%org, credits_posted = n, "leave credits posted"),
            Err(e) => tracing::error!(%org, error = ?e, "leave credit run failed"),
        }
    });
    Ok(Json(json!({ "started": true })))
}

// ---------- Daily review: informed leave ----------

/// The daily review's informed leave on `date`: an approved one-day request (source daily_review) that uses up a day
/// of leave type `t`, replacing the review's earlier leave for that day. `None` only removes the earlier one.
/// Returns Ok(Err(message)) when it cannot (balance short, other leave that day); then nothing has changed.
pub(crate) async fn review_leave(ctx: &mut Ctx, employee: Uuid, date: NaiveDate, t: Option<Uuid>) -> ApiResult<Result<(), String>> {
    let old: Option<(Uuid, Uuid, f64)> = sqlx::query_as(
        "SELECT id, leave_type_id, days::float8 FROM app.leave_requests
         WHERE employee_id = $1 AND source = 'daily_review' AND from_date = $2 AND state = 'approved' FOR UPDATE",
    )
    .bind(employee)
    .bind(date)
    .fetch_optional(&mut *ctx.tx)
    .await?;
    if old.as_ref().map(|o| o.1) == t {
        return Ok(Ok(()));
    }
    let lt = match t {
        Some(id) => match load_type(&mut ctx.tx, id).await?.filter(|x| x.state == "active") {
            Some(x) => Some(x),
            None => return Ok(Err("That leave type is not in use any more".into())),
        },
        None => None,
    };
    if let Some(lt) = &lt {
        let other: bool = sqlx::query_scalar(
            "SELECT EXISTS (SELECT 1 FROM app.leave_request_days d JOIN app.leave_requests r ON r.id = d.request_id
             WHERE d.employee_id = $1 AND d.work_date = $2 AND d.kind <> 'off' AND r.state IN ('pending', 'escalated', 'approved') AND r.id IS DISTINCT FROM $3)",
        )
        .bind(employee)
        .bind(date)
        .bind(old.as_ref().map(|o| o.0))
        .fetch_one(&mut *ctx.tx)
        .await?;
        if other {
            return Ok(Err("Leave is already asked for or approved on this day; see Leave requests".into()));
        }
        if lt.paid {
            let year = rules::leave_year(date, year_start_month(&mut ctx.tx, date).await?);
            let back = old.as_ref().filter(|o| o.1 == lt.id).map_or(0.0, |o| o.2);
            let left = balance(&mut ctx.tx, employee, lt.id, year).await? + back - pending(&mut ctx.tx, employee, lt.id, year, None).await?;
            if left - 1.0 < -lt.negative_allowed {
                let n = if left.fract() == 0.0 { format!("{left:.0}") } else { format!("{left:.1}") };
                return Ok(Err(format!("Only {n} day(s) of {} left; choose another leave type", lt.name)));
            }
        }
    }
    let me = ctx.user_id;
    if let Some((id, ..)) = old {
        sqlx::query("UPDATE app.leave_requests SET state = 'cancelled', cancelled_by = $2, cancelled_at = now(), cancel_reason = 'changed in the daily review', row_version = row_version + 1 WHERE id = $1")
            .bind(id)
            .bind(me)
            .execute(&mut *ctx.tx)
            .await?;
        sqlx::query(
            "INSERT INTO app.leave_ledger (org_id, employee_id, leave_type_id, leave_year, kind, days, request_id, note, created_by)
             SELECT org_id, employee_id, leave_type_id, leave_year, 'reversal', -sum(days), request_id, 'changed in the daily review', $2 FROM app.leave_ledger
             WHERE request_id = $1 GROUP BY org_id, employee_id, leave_type_id, leave_year, request_id HAVING sum(days) <> 0",
        )
        .bind(id)
        .bind(me)
        .execute(&mut *ctx.tx)
        .await?;
        ctx.audit(MANAGE, "leave_request", id, Some(json!({ "state": "approved" })), Some(json!({ "state": "cancelled" })), Some("changed in the daily review")).await?;
    }
    if let Some(lt) = lt {
        let id: Uuid = sqlx::query_scalar(
            "INSERT INTO app.leave_requests (org_id, employee_id, leave_type_id, from_date, to_date, first_day, last_day, days, reason, raised_by, on_behalf, source, levels, current_level, state)
             VALUES ($1, $2, $3, $4, $4, 'full', 'full', 1, 'Informed leave (daily review)', $5, true, 'daily_review', 1, 1, 'approved') RETURNING id",
        )
        .bind(ctx.org_id)
        .bind(employee)
        .bind(lt.id)
        .bind(date)
        .bind(me)
        .fetch_one(&mut *ctx.tx)
        .await?;
        sqlx::query("INSERT INTO app.leave_request_days (org_id, request_id, employee_id, work_date, portion, kind, counted, paid) VALUES ($1, $2, $3, $4, 'full', 'leave', 1, $5)")
            .bind(ctx.org_id)
            .bind(id)
            .bind(employee)
            .bind(date)
            .bind(lt.paid)
            .execute(&mut *ctx.tx)
            .await?;
        decision(ctx, id, 1, "approve", Some(me), Some("daily review")).await?;
        if lt.paid {
            let year = rules::leave_year(date, year_start_month(&mut ctx.tx, date).await?);
            ledger(ctx, employee, lt.id, year, "debit", -1.0, None, Some(id), None, None).await?;
        }
        let doc = request_doc(&mut ctx.tx, id).await?;
        ctx.audit(MANAGE, "leave_request", id, None, Some(doc), Some("daily review")).await?;
    }
    Ok(Ok(()))
}

/// For the daily review: each employee's days left this leave year per active leave type (paid ones only), keyed by
/// employee id, then leave type id.
pub(crate) async fn review_balances(tx: &mut Tx, employees: &[Uuid], date: NaiveDate) -> ApiResult<HashMap<Uuid, serde_json::Map<String, Value>>> {
    let year = rules::leave_year(date, year_start_month(tx, date).await?);
    let rows: Vec<(Uuid, Uuid, f64)> = sqlx::query_as(
        "SELECT l.employee_id, l.leave_type_id, sum(l.days)::float8 FROM app.leave_ledger l JOIN app.leave_types t ON t.id = l.leave_type_id
         WHERE l.employee_id = ANY($1) AND l.leave_year = $2 AND t.state = 'active' AND t.paid GROUP BY 1, 2",
    )
    .bind(employees)
    .bind(year)
    .fetch_all(&mut **tx)
    .await?;
    let mut out: HashMap<Uuid, serde_json::Map<String, Value>> = HashMap::new();
    for (e, t, d) in rows {
        out.entry(e).or_default().insert(t.to_string(), json!(d));
    }
    Ok(out)
}
