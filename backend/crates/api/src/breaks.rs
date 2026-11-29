//! Break templates BT1–BT4 (BK-09 named breaks): reusable breaks attached to shift versions.
//! A template's rule (paid, minutes, window) is fixed once saved; only its code, name and state change.

use crate::ctx::Ctx;
use crate::employees::{bad_param, employee_response, query_pairs};
use crate::error::{parse, ApiResult, Body};
use crate::org::{item, patch as org_patch, set_state, Kind, ITEM};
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
    let mut state = None;
    for (k, v) in query_pairs(raw)? {
        match k.as_str() {
            "state" if v == "active" || v == "inactive" => state = Some(v),
            "state" => return Err(bad_param("state", "active or inactive").into()),
            _ => return Err(AppError::unprocessable("unknown_field", "Unknown query parameter", format!("`{k}` is not supported")).into()),
        }
    }
    // With the shifts whose version in force today uses each template.
    let items: Value = sqlx::query_scalar(&format!(
        "SELECT coalesce(jsonb_agg({ITEM} || jsonb_build_object('shifts', (
             SELECT coalesce(jsonb_agg(DISTINCT s.code), '[]') FROM app.shift_version_breaks sb
             JOIN app.shift_versions v ON v.id = sb.shift_version_id JOIN app.shifts s ON s.id = v.shift_id
             WHERE sb.break_template_id = t.id AND v.id = (SELECT w.id FROM app.shift_versions w WHERE w.shift_id = s.id
                   AND w.state = 'approved' AND w.valid_from <= current_date ORDER BY w.valid_from DESC LIMIT 1)))
           ORDER BY lower(t.code)), '[]')
         FROM app.break_templates t WHERE $1::text IS NULL OR t.state::text = $1"
    ))
    .bind(state)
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
}

pub async fn create(mut ctx: Ctx, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    ctx.scope(MANAGE)?;
    if let Some((s, b)) = ctx.idempotency_begin(&headers, "POST /v1/attendance/break-templates", &raw).await? {
        return Ok(employee_response(StatusCode::from_u16(s).unwrap_or(StatusCode::OK), b));
    }
    let n: New = parse(raw)?;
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
        Some(c) => sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM app.break_templates WHERE lower(code) = lower($1))").bind(c).fetch_one(&mut *ctx.tx).await?,
        None => false,
    };
    if taken {
        errs.push(FieldError::new("code", "duplicate", "This code is already used"));
    }
    if !errs.is_empty() {
        return Err(AppError::validation(errs).into());
    }
    let id: Uuid = sqlx::query_scalar(
        "INSERT INTO app.break_templates (org_id, code, name, paid, minutes, window_start, window_end) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id",
    )
    .bind(ctx.org_id)
    .bind(code)
    .bind(name)
    .bind(n.paid)
    .bind(n.minutes)
    .bind(n.window_start)
    .bind(n.window_end)
    .fetch_one(&mut *ctx.tx)
    .await?;
    let doc = item(&mut ctx.tx, BREAK.table, id).await?;
    ctx.audit(MANAGE, BREAK.target, id, None, Some(doc.clone()), None).await?;
    ctx.idempotency_finish(&headers, 201, &doc).await?;
    ctx.commit().await?;
    Ok(employee_response(StatusCode::CREATED, doc))
}

// ---------- BT3 PATCH (code, name only) · BT4 deactivate / activate ----------

pub async fn patch(ctx: Ctx, Path(id): Path<Uuid>, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    org_patch(ctx, &BREAK, id, headers, raw).await
}
pub async fn deactivate(ctx: Ctx, Path(id): Path<Uuid>, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    set_state(ctx, &BREAK, id, headers, raw, "inactive").await
}
pub async fn activate(ctx: Ctx, Path(id): Path<Uuid>, headers: HeaderMap, Body(raw): Body) -> ApiResult<Response> {
    set_state(ctx, &BREAK, id, headers, raw, "active").await
}
