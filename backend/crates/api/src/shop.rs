//! Shop opened / Shop closed: chosen users close a branch for the day. Closing checks out everyone still in at
//! that branch (the day engine closes their open check-in at the closing time), refuses app and web check-ins
//! until the branch is opened again or the next day, and keeps later device punches without counting them.
//! Exempt: policy sets with SC-01 off, and the designations in SC-02 (e.g. security). Every open and close is
//! logged with who did it. The web asks for a 5-second press-and-hold before every close.

use crate::ctx::{Ctx, Scope};
use crate::employees::Tx;
use crate::error::ApiResult;
use axum::extract::Path;
use axum::Json;
use chrono::{NaiveDate, NaiveDateTime};
use payroll_core::policy::AtSettings;
use serde_json::{json, Value};
use shared::AppError;
use sqlx::Row;
use uuid::Uuid;

const MANAGE: &str = "attendance.shop.manage";

/// The branches this user may open and close: all with organisation scope, else the scoped branches plus the
/// user's own master branch (a store manager's own outlet).
async fn branches(tx: &mut Tx, scope: &Scope, me: Option<Uuid>) -> ApiResult<Option<Vec<Uuid>>> {
    if scope.org {
        return Ok(None);
    }
    let mut ids = scope.branches.clone();
    if let Some(e) = me {
        let own: Option<Uuid> = sqlx::query_scalar(
            "SELECT master_branch_id FROM app.employee_job_versions WHERE employee_id = $1 AND state = 'active' AND valid @> current_date",
        )
        .bind(e)
        .fetch_optional(&mut **tx)
        .await?;
        ids.extend(own);
    }
    Ok(Some(ids))
}

/// When the employee's master branch is closed on `date` and Shop closed applies to them: the closing time,
/// local to the branch. None while open, never closed that day, or exempt.
pub(crate) async fn closed_at(tx: &mut Tx, employee: Uuid, date: NaiveDate, s: &AtSettings) -> ApiResult<Option<NaiveDateTime>> {
    if !s.shop_close_applies {
        return Ok(None);
    }
    let at: Option<NaiveDateTime> = sqlx::query_scalar(
        "SELECT (e.at AT TIME ZONE b.time_zone)
         FROM app.employee_job_versions jv JOIN app.branches b ON b.id = jv.master_branch_id
         JOIN LATERAL (SELECT kind, at FROM app.shop_events se WHERE se.branch_id = jv.master_branch_id AND se.work_date = $2
                       ORDER BY se.at DESC LIMIT 1) e ON e.kind = 'closed'
         WHERE jv.employee_id = $1 AND jv.state = 'active' AND jv.valid @> $2::date
           AND (jv.designation_id IS NULL OR NOT (jv.designation_id = ANY ($3)))",
    )
    .bind(employee)
    .bind(date)
    .bind(&s.shop_close_exempt_designations)
    .fetch_optional(&mut **tx)
    .await?;
    Ok(at)
}

/// The branches the user may manage, each with today's state and log.
pub async fn list(mut ctx: Ctx) -> ApiResult<Json<Value>> {
    let scope = ctx.scope(MANAGE)?;
    let only = branches(&mut ctx.tx, &scope, ctx.employee_id).await?;
    let rows = sqlx::query(
        "SELECT b.id, b.name, b.short_code, (now() AT TIME ZONE b.time_zone)::date AS today,
                coalesce((SELECT jsonb_agg(jsonb_build_object('kind', se.kind, 'at', se.at, 'by', u.display_name) ORDER BY se.at)
                          FROM app.shop_events se LEFT JOIN app.users u ON u.id = se.by_user
                          WHERE se.branch_id = b.id AND se.work_date = (now() AT TIME ZONE b.time_zone)::date), '[]') AS log
         FROM app.branches b WHERE b.state = 'active' AND ($1::uuid[] IS NULL OR b.id = ANY ($1)) ORDER BY b.name",
    )
    .bind(&only)
    .fetch_all(&mut *ctx.tx)
    .await?;
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            let log: Value = r.get("log");
            let closed = log.as_array().and_then(|l| l.last()).is_some_and(|e| e["kind"] == "closed");
            json!({ "id": r.get::<Uuid, _>("id"), "name": r.get::<String, _>("name"), "short_code": r.get::<String, _>("short_code"),
                    "work_date": r.get::<NaiveDate, _>("today"), "state": if closed { "closed" } else { "open" }, "log": log })
        })
        .collect();
    ctx.commit().await?;
    Ok(Json(json!({ "items": items })))
}

async fn record(mut ctx: Ctx, branch: Uuid, kind: &str) -> ApiResult<Json<Value>> {
    let scope = ctx.scope(MANAGE)?;
    if let Some(ids) = branches(&mut ctx.tx, &scope, ctx.employee_id).await? {
        if !ids.contains(&branch) {
            return Err(AppError::not_found().into());
        }
    }
    let row: Option<(NaiveDate, Option<String>)> = sqlx::query_as(
        "SELECT (now() AT TIME ZONE b.time_zone)::date,
                (SELECT se.kind FROM app.shop_events se WHERE se.branch_id = b.id AND se.work_date = (now() AT TIME ZONE b.time_zone)::date ORDER BY se.at DESC LIMIT 1)
         FROM app.branches b WHERE b.id = $1 AND b.state = 'active'",
    )
    .bind(branch)
    .fetch_optional(&mut *ctx.tx)
    .await?;
    let Some((date, last)) = row else { return Err(AppError::not_found().into()) };
    let is_closed = last.as_deref() == Some("closed");
    if (kind == "closed") == is_closed {
        let msg = if is_closed { "The shop is already closed" } else { "The shop is already open" };
        return Err(AppError::unprocessable("already_done", "Nothing to change", msg).into());
    }
    let id: Uuid = sqlx::query_scalar("INSERT INTO app.shop_events (org_id, branch_id, work_date, kind) VALUES ($1, $2, $3, $4) RETURNING id")
        .bind(ctx.org_id)
        .bind(branch)
        .bind(date)
        .bind(kind)
        .fetch_one(&mut *ctx.tx)
        .await?;
    ctx.audit(MANAGE, "branch", branch, None, Some(json!({ "shop": kind, "work_date": date })), None).await?;
    // Recalculate today for everyone whose master branch this is and who punched today: closing ends their open
    // check-in, opening again undoes it.
    let people: Vec<Uuid> = sqlx::query_scalar(
        "SELECT DISTINCT p.employee_id FROM app.raw_punches p
         JOIN app.employee_job_versions jv ON jv.employee_id = p.employee_id AND jv.state = 'active' AND jv.valid @> $2::date
         WHERE jv.master_branch_id = $1 AND p.punched_at > now() - interval '36 hours'",
    )
    .bind(branch)
    .bind(date)
    .fetch_all(&mut *ctx.tx)
    .await?;
    for e in &people {
        crate::days::recalc_day(&mut ctx.tx, ctx.org_id, *e, date, if kind == "closed" { "shop closed" } else { "shop opened" }).await?;
    }
    ctx.commit().await?;
    Ok(Json(json!({ "id": id, "branch_id": branch, "kind": kind, "work_date": date, "recalculated": people.len() })))
}

pub async fn close(ctx: Ctx, Path(branch): Path<Uuid>) -> ApiResult<Json<Value>> {
    record(ctx, branch, "closed").await
}

pub async fn open(ctx: Ctx, Path(branch): Path<Uuid>) -> ApiResult<Json<Value>> {
    record(ctx, branch, "opened").await
}
