//! Break templates BT1–BT4 (BK-09 named breaks): reusable breaks attached to shift versions.
//! A template no shift version uses can be edited in full; once used, only its name and state change, so past days
//! recalculate the same. The branches a template belongs to (`branch_ids`, empty = every branch) never affect a
//! day's sums, so they can change at any time, like the name.

use crate::ctx::{if_match, stale, Ctx};
use crate::employees::{bad_param, employee_response, query_pairs};
use crate::error::{parse, ApiResult, Body};
use crate::org::{item, patch as org_patch, set_state, Kind, ITEM};
use crate::shifts::branch_list;
use axum::extract::{Path, RawQuery};
use axum::http::{HeaderMap, StatusCode};
use axum::response::Response;
use axum::Json;
use chrono::NaiveTime;
use serde::Deserialize;
use serde_json::{json, Value};
use shared::{AppError, FieldError};
use uuid::Uuid;

const MANAGE: &str = "attendance.shift.manage";
const BREAK: Kind = Kind { table: "break_templates", target: "break_template", manage: MANAGE, code: "code", named: true, extra: &[] };

// ---------- BT1 GET /attendance/break-templates ----------

pub async fn list(mut ctx: Ctx, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    if !(ctx.has("attendance.roster.view") || ctx.has(MANAGE)) {
        return Err(AppError::forbidden().into());
    }
    let (mut state, mut branch) = (None, None);
    for (k, v) in query_pairs(raw)? {
        match k.as_str() {
            "state" if v == "active" || v == "inactive" => state = Some(v),
            "state" => return Err(bad_param("state", "active or inactive").into()),
            // Templates usable at this branch: its own and the every-branch ones.
            "branch" => branch = Some(v.parse::<Uuid>().map_err(|_| bad_param("branch", "a branch id"))?),
            _ => return Err(AppError::unprocessable("unknown_field", "Unknown query parameter", format!("`{k}` is not supported")).into()),
        }
    }
    // With the shifts whose version in force today uses each template.
    let items: Value = sqlx::query_scalar(&format!(
        "SELECT coalesce(jsonb_agg({ITEM} || jsonb_build_object('used', EXISTS (SELECT 1 FROM app.shift_version_breaks x WHERE x.break_template_id = t.id), 'shifts', (
             SELECT coalesce(jsonb_agg(DISTINCT s.code), '[]') FROM app.shift_version_breaks sb
             JOIN app.shift_versions v ON v.id = sb.shift_version_id JOIN app.shifts s ON s.id = v.shift_id
             WHERE sb.break_template_id = t.id AND v.id = (SELECT w.id FROM app.shift_versions w WHERE w.shift_id = s.id
                   AND w.state = 'approved' AND w.valid_from <= current_date ORDER BY w.valid_from DESC LIMIT 1)))
           ORDER BY lower(t.code)), '[]')
         FROM app.break_templates t WHERE ($1::text IS NULL OR t.state::text = $1)
           AND ($2::uuid IS NULL OR cardinality(t.branch_ids) = 0 OR $2 = ANY(t.branch_ids))"
    ))
    .bind(state)
    .bind(branch)
    .fetch_one(&mut *ctx.tx)
    .await?;
    ctx.commit().await?;
    Ok(Json(json!({ "items": items })))
}

// ---------- BT2 POST /attendance/break-templates ----------

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct New {
    code: Option<String>,
    name: Option<String>,
    #[serde(default)]
    paid: bool,
    minutes: Option<i32>,
    window_start: Option<NaiveTime>,
    window_end: Option<NaiveTime>,
    /// Missing, null or [] = every branch.
    branch_ids: Option<Value>,
}

pub async fn create(mut ctx: Ctx, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    ctx.scope(MANAGE)?;
    if let Some((s, b)) = ctx.idempotency_begin(&headers, "POST /v1/attendance/break-templates", &raw).await? {
        return Ok(employee_response(StatusCode::from_u16(s).unwrap_or(StatusCode::OK), b));
    }
    let n: New = parse(raw)?;
    let (code, name, branches) = check(&mut ctx, &n, None).await?;
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO app.break_templates (org_id, code, name, paid, minutes, window_start, window_end, branch_ids)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id",
    )
    .bind(ctx.org_id)
    .bind(code)
    .bind(name)
    .bind(n.paid)
    .bind(n.minutes)
    .bind(n.window_start)
    .bind(n.window_end)
    .bind(&branches)
    .fetch_one(&mut *ctx.tx)
    .await?;
    let doc = item(&mut ctx.tx, BREAK.table, id).await?;
    ctx.audit(MANAGE, BREAK.target, id, None, Some(doc.clone()), None).await?;
    ctx.idempotency_finish(&headers, 201, &doc).await?;
    ctx.commit().await?;
    Ok(employee_response(StatusCode::CREATED, doc))
}

// ---------- BT3 PATCH · BT4 deactivate / activate ----------

/// A name-only body renames any template, and a body of name and/or branch_ids changes those on any template;
/// a full body (as for create) edits a template no shift version uses.
pub async fn patch(mut ctx: Ctx, Path(id): Path<Uuid>, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    if raw.as_object().is_some_and(|m| m.keys().all(|k| k == "name")) {
        return org_patch(ctx, &BREAK, id, headers, raw).await;
    }
    if raw.as_object().is_some_and(|m| m.contains_key("branch_ids") && m.keys().all(|k| k == "name" || k == "branch_ids")) {
        return patch_branches(ctx, id, headers, raw).await;
    }
    ctx.scope(MANAGE)?;
    let expected = if_match(&headers)?;
    let n: New = parse(raw)?;
    let v: i32 = sqlx::query_scalar("SELECT row_version FROM app.break_templates WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *ctx.tx)
        .await?
        .ok_or_else(AppError::not_found)?;
    if v != expected {
        return Err(stale(v));
    }
    let used: bool = sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM app.shift_version_breaks WHERE break_template_id = $1)")
        .bind(id)
        .fetch_one(&mut *ctx.tx)
        .await?;
    if used {
        return Err(AppError::conflict("in_use", "Break template in use", "A shift uses this template, so only its name can change. Make a new template instead.").into());
    }
    let (code, name, branches) = check(&mut ctx, &n, Some(id)).await?;
    let old = item(&mut ctx.tx, BREAK.table, id).await?;
    sqlx::query(
        "UPDATE app.break_templates SET code = $2, name = $3, paid = $4, minutes = $5, window_start = $6, window_end = $7,
             branch_ids = $8, row_version = row_version + 1 WHERE id = $1",
    )
    .bind(id)
    .bind(code)
    .bind(name)
    .bind(n.paid)
    .bind(n.minutes)
    .bind(n.window_start)
    .bind(n.window_end)
    .bind(&branches)
    .execute(&mut *ctx.tx)
    .await?;
    let new = item(&mut ctx.tx, BREAK.table, id).await?;
    ctx.audit(MANAGE, BREAK.target, id, Some(old), Some(new.clone()), None).await?;
    ctx.commit().await?;
    Ok(employee_response(StatusCode::OK, new))
}

/// The name and branches of any template, used or not: neither changes how a day is calculated.
async fn patch_branches(mut ctx: Ctx, id: Uuid, headers: HeaderMap, raw: Value) -> ApiResult<Response> {
    ctx.scope(MANAGE)?;
    let expected = if_match(&headers)?;
    let v: i32 = sqlx::query_scalar("SELECT row_version FROM app.break_templates WHERE id = $1 FOR UPDATE")
        .bind(id)
        .fetch_optional(&mut *ctx.tx)
        .await?
        .ok_or_else(AppError::not_found)?;
    if v != expected {
        return Err(stale(v));
    }
    let mut errs = Vec::new();
    let name = match raw.get("name") {
        None | Some(Value::Null) => None,
        Some(Value::String(s)) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Some(_) => {
            errs.push(FieldError::new("name", "required", "This is required"));
            None
        }
    };
    let branches = branch_list(&mut ctx.tx, raw.get("branch_ids"), &mut errs).await?;
    if !errs.is_empty() {
        return Err(AppError::validation(errs).into());
    }
    let old = item(&mut ctx.tx, BREAK.table, id).await?;
    sqlx::query("UPDATE app.break_templates SET name = coalesce($2, name), branch_ids = $3, row_version = row_version + 1 WHERE id = $1")
        .bind(id)
        .bind(name)
        .bind(&branches)
        .execute(&mut *ctx.tx)
        .await?;
    let new = item(&mut ctx.tx, BREAK.table, id).await?;
    ctx.audit(MANAGE, BREAK.target, id, Some(old), Some(new.clone()), None).await?;
    ctx.commit().await?;
    Ok(employee_response(StatusCode::OK, new))
}
pub async fn deactivate(ctx: Ctx, Path(id): Path<Uuid>, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    set_state(ctx, &BREAK, id, headers, raw, "inactive").await
}
pub async fn activate(ctx: Ctx, Path(id): Path<Uuid>, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    set_state(ctx, &BREAK, id, headers, raw, "active").await
}

/// Checks a full template body; the code must be free in the org (other than `except`, the template being edited).
async fn check(ctx: &mut Ctx, n: &New, except: Option<Uuid>) -> ApiResult<(String, String, Vec<Uuid>)> {
    let mut errs = Vec::new();
    let text = |v: &Option<String>, k: &str, errs: &mut Vec<FieldError>| match v.as_deref().map(str::trim) {
        Some(s) if !s.is_empty() => Some(s.to_string()),
        _ => {
            errs.push(FieldError::new(k, "required", "This is required"));
            None
        }
    };
    let (code, name) = (text(&n.code, "code", &mut errs), text(&n.name, "name", &mut errs));
    match n.minutes {
        Some(m) if (1..=480).contains(&m) => {}
        Some(_) => errs.push(FieldError::new("minutes", "invalid_value", "1 to 480 minutes")),
        None => errs.push(FieldError::new("minutes", "required", "How long the break is")),
    }
    match (n.window_start, n.window_end) {
        (Some(a), Some(b)) if a == b => errs.push(FieldError::new("window_end", "invalid_value", "The window needs a start and a different end")),
        (Some(_), None) | (None, Some(_)) => errs.push(FieldError::new("window_end", "required", "Give both window times, or neither")),
        _ => {}
    }
    let taken: bool = match &code {
        Some(c) => sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM app.break_templates WHERE lower(code) = lower($1) AND id IS DISTINCT FROM $2)").bind(c).bind(except).fetch_one(&mut *ctx.tx).await?,
        None => false,
    };
    if taken {
        errs.push(FieldError::new("code", "duplicate", "This code is already used"));
    }
    let branches = branch_list(&mut ctx.tx, n.branch_ids.as_ref(), &mut errs).await?;
    if !errs.is_empty() {
        return Err(AppError::validation(errs).into());
    }
    Ok((code.unwrap_or_default(), name.unwrap_or_default(), branches))
}
