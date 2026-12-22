//! Vendor audit (US-VC-01, US-VC-02): every organisation's audit log, read-only, and the vendor log of
//! the vendor's own actions. Vendor accounts only (the `Vendor` extractor refuses client tokens).
//! `app_vendor` reads `audit_log` through its own policy (migration 0039) and no other client table;
//! actor names come from `app.audit_actor_names`, which returns names and kind only.

use crate::employees::{bad_param, query_pairs};
use crate::error::ApiResult;
use crate::imports::{xlsx, xlsx_response};
use crate::vendor::{VLog, Vendor};
use axum::extract::RawQuery;
use axum::response::Response;
use axum::Json;
use chrono::NaiveDate;
use serde_json::{json, Map, Value};
use shared::AppError;
use sqlx::{Postgres, QueryBuilder, Row};
use std::collections::HashMap;
use uuid::Uuid;

/// AC-VC-01.9: a search across every organisation covers at most this many days.
const MAX_DAYS_ALL_ORGS: i64 = 92;
/// AC-VC-01.7: the most rows one export holds.
const MAX_EXPORT_ROWS: i64 = 50_000;
/// Excel's limit for one cell is 32,767 characters.
const MAX_CELL: usize = 32_000;

struct Params(Vec<(String, String)>);

impl Params {
    fn parse(raw: Option<String>, allowed: &[&str]) -> ApiResult<Self> {
        let pairs = query_pairs(raw)?;
        if let Some((k, _)) = pairs.iter().find(|(k, _)| !allowed.contains(&k.as_str())) {
            return Err(AppError::unprocessable("unknown_field", "Unknown query parameter", format!("`{k}` is not supported")).into());
        }
        Ok(Params(pairs.into_iter().filter(|(_, v)| !v.trim().is_empty()).collect()))
    }
    fn get(&self, k: &str) -> Option<String> {
        self.0.iter().find(|(n, _)| n == k).map(|(_, v)| v.trim().to_string())
    }
    fn uuid(&self, k: &str) -> ApiResult<Option<Uuid>> {
        Ok(self.get(k).map(|v| v.parse::<Uuid>().map_err(|_| bad_param(k, "Not a valid id"))).transpose()?)
    }
    /// Every value of a repeatable parameter; each may also hold a comma-separated list.
    fn uuids(&self, k: &str) -> ApiResult<Vec<Uuid>> {
        let mut out = Vec::new();
        for (_, v) in self.0.iter().filter(|(n, _)| n == k) {
            for part in v.split(',').map(str::trim).filter(|p| !p.is_empty()) {
                out.push(part.parse::<Uuid>().map_err(|_| bad_param(k, "Not a valid id"))?);
            }
        }
        Ok(out)
    }
    fn day(&self, k: &str) -> ApiResult<Option<NaiveDate>> {
        Ok(self.get(k).map(|v| v.parse::<NaiveDate>().map_err(|_| bad_param(k, "Use YYYY-MM-DD"))).transpose()?)
    }
    fn limit(&self) -> ApiResult<i64> {
        match self.get("limit") {
            Some(l) => Ok(l.parse().ok().filter(|n| (1..=200).contains(n)).ok_or_else(|| bad_param("limit", "1 to 200"))?),
            None => Ok(100),
        }
    }
    fn before(&self) -> ApiResult<Option<i64>> {
        Ok(self.get("before").map(|v| v.parse().map_err(|_| bad_param("before", "Use next_before from the last page"))).transpose()?)
    }
    /// The filters as given, for the vendor log (AC-VC-02.3). Paging keys left out.
    fn as_json(&self) -> Value {
        let mut m = Map::new();
        for (k, v) in self.0.iter().filter(|(k, _)| k != "limit" && k != "before") {
            match m.get_mut(k) {
                Some(Value::Array(a)) => a.push(json!(v)),
                Some(old) => *old = json!([old.clone(), v]),
                None => {
                    m.insert(k.clone(), json!(v));
                }
            }
        }
        Value::Object(m)
    }
}

/// `from` / `to` are India dates, both included (AC-VC-01.2).
fn push_dates(qb: &mut QueryBuilder<'_, Postgres>, col: &str, from: Option<NaiveDate>, to: Option<NaiveDate>) {
    if let Some(d) = from {
        qb.push(format!(" AND {col} >= (")).push_bind(d).push("::date::timestamp AT TIME ZONE 'Asia/Kolkata')");
    }
    if let Some(d) = to {
        qb.push(format!(" AND {col} < (")).push_bind(d).push("::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata'");
    }
}

fn dates(p: &Params) -> ApiResult<(Option<NaiveDate>, Option<NaiveDate>)> {
    let (from, to) = (p.day("from")?, p.day("to")?);
    if let (Some(f), Some(t)) = (from, to) {
        if t < f {
            return Err(bad_param("to", "Must be on or after the from date").into());
        }
    }
    Ok((from, to))
}

// ---------- US-VC-01: every organisation's audit log ----------

const AUDIT_PARAMS: [&str; 10] = ["org_id", "from", "to", "action", "actor_kind", "actor_id", "target_type", "target_id", "limit", "before"];

/// Builds the filtered audit query. `limit` = rows to fetch (None = no limit).
fn audit_query<'a>(p: &Params, orgs: &'a [Uuid], limit: Option<i64>, before: Option<i64>) -> ApiResult<QueryBuilder<'a, Postgres>> {
    let (from, to) = dates(p)?;
    if orgs.is_empty() {
        if let (Some(f), Some(t)) = (from, to) {
            if (t - f).num_days() + 1 > MAX_DAYS_ALL_ORGS {
                return Err(AppError::unprocessable(
                    "range_too_wide",
                    "Choose an organisation or a shorter range",
                    format!("Across every organisation a search covers at most {MAX_DAYS_ALL_ORGS} days"),
                )
                .into());
            }
        }
    }
    let mut qb = QueryBuilder::new(
        "SELECT a.id, a.occurred_at, a.org_id, o.short_code, o.name AS org_name, a.actor_kind::text AS actor_kind, a.actor_id,
                a.action, a.target_type, a.target_id, a.old_values, a.new_values, a.reason, a.correlation_id
         FROM app.audit_log a JOIN app.organisations o ON o.id = a.org_id WHERE true",
    );
    if !orgs.is_empty() {
        qb.push(" AND a.org_id = ANY(").push_bind(orgs).push(")");
    }
    push_dates(&mut qb, "a.occurred_at", from, to);
    if let Some(v) = p.get("action") {
        qb.push(" AND a.action = ").push_bind(v);
    }
    if let Some(v) = p.get("actor_kind") {
        if !["user", "vendor", "system"].contains(&v.as_str()) {
            return Err(bad_param("actor_kind", "user, vendor or system").into());
        }
        qb.push(" AND a.actor_kind = ").push_bind(v).push("::app.actor_kind");
    }
    if let Some(v) = p.uuid("actor_id")? {
        qb.push(" AND a.actor_id = ").push_bind(v);
    }
    if let Some(v) = p.get("target_type") {
        qb.push(" AND a.target_type = ").push_bind(v);
    }
    if let Some(v) = p.uuid("target_id")? {
        qb.push(" AND a.target_id = ").push_bind(v);
    }
    if let Some(b) = before {
        qb.push(" AND a.id < ").push_bind(b);
    }
    qb.push(" ORDER BY a.id DESC");
    if let Some(l) = limit {
        qb.push(" LIMIT ").push_bind(l);
    }
    Ok(qb)
}

/// Actor names: organisation users through `audit_actor_names`, vendor users from `vendor_users`.
async fn actor_names(v: &mut Vendor, rows: &[sqlx::postgres::PgRow]) -> ApiResult<HashMap<Uuid, (String, Option<String>)>> {
    let mut users: Vec<Uuid> = Vec::new();
    let mut vendors: Vec<Uuid> = Vec::new();
    for r in rows {
        if let Some(id) = r.get::<Option<Uuid>, _>("actor_id") {
            match r.get::<String, _>("actor_kind").as_str() {
                "user" => users.push(id),
                "vendor" => vendors.push(id),
                _ => {}
            }
        }
    }
    users.sort();
    users.dedup();
    vendors.sort();
    vendors.dedup();
    let mut out = HashMap::new();
    if !users.is_empty() {
        let found = sqlx::query("SELECT id, display_name, kind FROM app.audit_actor_names($1)").bind(&users).fetch_all(&mut *v.tx).await?;
        for r in found {
            out.insert(r.get::<Uuid, _>("id"), (r.get::<String, _>("display_name"), Some(r.get::<String, _>("kind"))));
        }
    }
    if !vendors.is_empty() {
        let found = sqlx::query("SELECT id, display_name FROM app.vendor_users WHERE id = ANY($1)").bind(&vendors).fetch_all(&mut *v.tx).await?;
        for r in found {
            out.insert(r.get::<Uuid, _>("id"), (r.get::<String, _>("display_name"), None));
        }
    }
    Ok(out)
}

fn audit_item(r: &sqlx::postgres::PgRow, names: &HashMap<Uuid, (String, Option<String>)>) -> Value {
    let actor = r.get::<Option<Uuid>, _>("actor_id");
    let (name, user_kind) = actor.and_then(|a| names.get(&a).cloned()).map_or((None, None), |(n, k)| (Some(n), k));
    json!({
        "id": r.get::<i64, _>("id"),
        "occurred_at": r.get::<chrono::DateTime<chrono::Utc>, _>("occurred_at"),
        "organisation": { "id": r.get::<Uuid, _>("org_id"), "short_code": r.get::<String, _>("short_code"), "name": r.get::<String, _>("org_name") },
        "actor_kind": r.get::<String, _>("actor_kind"),
        "actor_id": actor,
        "actor_name": name,
        "actor_user_kind": user_kind,
        "action": r.get::<String, _>("action"),
        "target_type": r.get::<String, _>("target_type"),
        "target_id": r.get::<Option<Uuid>, _>("target_id"),
        "old_values": r.get::<Option<Value>, _>("old_values"),
        "new_values": r.get::<Option<Value>, _>("new_values"),
        "reason": r.get::<Option<String>, _>("reason"),
        "correlation_id": r.get::<Option<Uuid>, _>("correlation_id"),
    })
}

/// VA1 `GET /v1/vendor/audit`: newest first, paged by `before` (AC-VC-01.1–4, 8, 9). The first page of
/// each search is written to the vendor log (AC-VC-02.3); later pages are not.
pub async fn audit(mut v: Vendor, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    let p = Params::parse(raw, &AUDIT_PARAMS)?;
    let (limit, before) = (p.limit()?, p.before()?);
    let orgs = p.uuids("org_id")?;
    let rows = audit_query(&p, &orgs, Some(limit + 1), before)?.build().fetch_all(&mut *v.tx).await?;
    let names = actor_names(&mut v, &rows).await?;
    let more = rows.len() as i64 > limit;
    let items: Vec<Value> = rows.iter().take(limit as usize).map(|r| audit_item(r, &names)).collect();
    let next_before = more.then(|| rows[limit as usize - 1].get::<i64, _>("id"));
    if before.is_none() {
        let filters = p.as_json();
        v.vlog(VLog { action: "audit.search", target_type: "audit_log", target_id: None, org: single(&orgs), old: None, new: Some(filters), reason: None })
            .await?;
    }
    v.tx.commit().await?;
    Ok(Json(json!({ "items": items, "next_before": next_before })))
}

/// The organisation a search or export was limited to, when it was exactly one.
fn single(orgs: &[Uuid]) -> Option<Uuid> {
    (orgs.len() == 1).then(|| orgs[0])
}

fn cell(v: Option<Value>) -> String {
    let s = match v {
        None | Some(Value::Null) => String::new(),
        Some(v) => v.to_string(),
    };
    if s.len() > MAX_CELL {
        let mut end = MAX_CELL;
        while !s.is_char_boundary(end) {
            end -= 1;
        }
        format!("{}…", &s[..end])
    } else {
        s
    }
}

/// VA2 `GET /v1/vendor/audit/export`: the filtered list as Excel, up to 50,000 rows (AC-VC-01.7).
pub async fn audit_export(mut v: Vendor, RawQuery(raw): RawQuery) -> ApiResult<Response> {
    let p = Params::parse(raw, &AUDIT_PARAMS[..8])?;
    let orgs = p.uuids("org_id")?;
    let rows = audit_query(&p, &orgs, Some(MAX_EXPORT_ROWS + 1), None)?.build().fetch_all(&mut *v.tx).await?;
    if rows.len() as i64 > MAX_EXPORT_ROWS {
        return Err(AppError::unprocessable(
            "too_many_rows",
            "Too many entries to export",
            format!("More than {MAX_EXPORT_ROWS} entries match; choose an organisation or a shorter range"),
        )
        .into());
    }
    let names = actor_names(&mut v, &rows).await?;
    let mut sheet: Vec<Vec<String>> = vec![[
        "Time (India)", "Org code", "Organisation", "Actor", "Actor type", "Action", "Target type", "Target id", "Reason", "Before", "After",
        "Correlation id",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect()];
    let ist = chrono::FixedOffset::east_opt(5 * 3600 + 1800).ok_or_else(AppError::internal)?;
    for r in &rows {
        let actor = r.get::<Option<Uuid>, _>("actor_id");
        let kind = r.get::<String, _>("actor_kind");
        let (name, user_kind) = actor.and_then(|a| names.get(&a).cloned()).unwrap_or((String::new(), None));
        let actor_type = match (kind.as_str(), user_kind.as_deref()) {
            ("user", Some(k)) => format!("user ({k})"),
            (k, _) => k.to_string(),
        };
        sheet.push(vec![
            r.get::<chrono::DateTime<chrono::Utc>, _>("occurred_at").with_timezone(&ist).format("%Y-%m-%d %H:%M:%S").to_string(),
            r.get::<String, _>("short_code"),
            r.get::<String, _>("org_name"),
            if kind == "system" { "System".into() } else { name },
            actor_type,
            r.get::<String, _>("action"),
            r.get::<String, _>("target_type"),
            r.get::<Option<Uuid>, _>("target_id").map(|u| u.to_string()).unwrap_or_default(),
            r.get::<Option<String>, _>("reason").unwrap_or_default(),
            cell(r.get::<Option<Value>, _>("old_values")),
            cell(r.get::<Option<Value>, _>("new_values")),
            r.get::<Option<Uuid>, _>("correlation_id").map(|u| u.to_string()).unwrap_or_default(),
        ]);
    }
    let mut filters = p.as_json();
    filters["rows"] = json!(rows.len());
    v.vlog(VLog { action: "audit.export", target_type: "audit_log", target_id: None, org: single(&orgs), old: None, new: Some(filters), reason: None })
        .await?;
    v.tx.commit().await?;
    let bytes = xlsx(&sheet).map_err(|_| AppError::internal())?;
    let stamp = chrono::Utc::now().with_timezone(&ist).format("%Y-%m-%d");
    Ok(xlsx_response(bytes, &format!("audit-log-{stamp}.xlsx")))
}

// ---------- US-VC-02: the vendor log ----------

const VENDOR_PARAMS: [&str; 7] = ["from", "to", "vendor_user_id", "action", "org_id", "limit", "before"];

/// VA3 `GET /v1/vendor/audit/vendor-actions`: the vendor log, newest first (AC-VC-02.6).
pub async fn vendor_actions(mut v: Vendor, RawQuery(raw): RawQuery) -> ApiResult<Json<Value>> {
    let p = Params::parse(raw, &VENDOR_PARAMS)?;
    let (limit, before) = (p.limit()?, p.before()?);
    let (from, to) = dates(&p)?;
    let orgs = p.uuids("org_id")?;
    let mut qb: QueryBuilder<'_, Postgres> = QueryBuilder::new(
        "SELECT l.id, jsonb_build_object('id', l.id, 'occurred_at', l.occurred_at,
            'vendor_user', jsonb_build_object('id', u.id, 'name', u.display_name, 'email', u.email),
            'action', l.action, 'target_type', l.target_type, 'target_id', l.target_id,
            'organisation', CASE WHEN o.id IS NULL THEN NULL ELSE jsonb_build_object('id', o.id, 'short_code', o.short_code, 'name', o.name) END,
            'plan', CASE WHEN l.target_type = 'plan' THEN (SELECT jsonb_build_object('id', pl.id, 'code', pl.code, 'name', pl.name)
                                                          FROM app.plans pl WHERE pl.id = l.target_id) END,
            'old_values', l.old_values, 'new_values', l.new_values, 'reason', l.reason, 'correlation_id', l.correlation_id) AS item
         FROM app.vendor_audit_log l JOIN app.vendor_users u ON u.id = l.vendor_user_id
         LEFT JOIN app.organisations o ON o.id = l.org_id WHERE true",
    );
    push_dates(&mut qb, "l.occurred_at", from, to);
    if let Some(u) = p.uuid("vendor_user_id")? {
        qb.push(" AND l.vendor_user_id = ").push_bind(u);
    }
    if let Some(a) = p.get("action") {
        qb.push(" AND l.action = ").push_bind(a);
    }
    if !orgs.is_empty() {
        qb.push(" AND l.org_id = ANY(").push_bind(&orgs).push(")");
    }
    if let Some(b) = before {
        qb.push(" AND l.id < ").push_bind(b);
    }
    qb.push(" ORDER BY l.id DESC LIMIT ").push_bind(limit + 1);
    let rows = qb.build().fetch_all(&mut *v.tx).await?;
    v.tx.commit().await?;
    let more = rows.len() as i64 > limit;
    let items: Vec<Value> = rows.iter().take(limit as usize).map(|r| r.get("item")).collect();
    let next_before = more.then(|| rows[limit as usize - 1].get::<i64, _>("id"));
    Ok(Json(json!({ "items": items, "next_before": next_before })))
}

/// VA4 `GET /v1/vendor/audit/options`: values for the filter lists: the actions seen in each log, the
/// target types, and the vendor users.
pub async fn options(mut v: Vendor) -> ApiResult<Json<Value>> {
    let actions: Vec<String> = sqlx::query_scalar("SELECT DISTINCT action FROM app.audit_log ORDER BY 1").fetch_all(&mut *v.tx).await?;
    let targets: Vec<String> = sqlx::query_scalar("SELECT DISTINCT target_type FROM app.audit_log ORDER BY 1").fetch_all(&mut *v.tx).await?;
    let vendor_actions: Vec<String> =
        sqlx::query_scalar("SELECT DISTINCT action FROM app.vendor_audit_log ORDER BY 1").fetch_all(&mut *v.tx).await?;
    let users: Vec<Value> = sqlx::query_scalar(
        "SELECT jsonb_build_object('id', id, 'name', display_name, 'email', email) FROM app.vendor_users ORDER BY display_name",
    )
    .fetch_all(&mut *v.tx)
    .await?;
    v.tx.commit().await?;
    Ok(Json(json!({ "actions": actions, "target_types": targets, "vendor_actions": vendor_actions, "vendor_users": users })))
}
