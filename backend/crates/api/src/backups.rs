//! Daily backups to Cloud Storage. The bucket is BACKUP_BUCKET; its lifecycle rule deletes objects after 14 days.
//!
//! The nightly job (`/internal/jobs/backup`) writes, from one consistent snapshot:
//! - `full/<date>.zip`: every table and the migration history, for the vendor. Same files and manifest as
//!   `deploy/backup.py`, so deploy/README.md's restore steps apply.
//! - `orgs/<org id>/<date>.zip`: one organisation's rows, which its admins download (`org.backup.download`).
//!   Sign-in secrets, sessions, device tokens and request keys are left out.
//!
//! The service account may add and read objects but not replace or delete them, so a backup, once written, stays
//! until it expires. A second run on the same day leaves that day's files as they are. Dates are India dates.

use crate::ctx::Ctx;
use crate::error::ApiResult;
use crate::AppState;
use axum::extract::Path;
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::Json;
use chrono::NaiveDate;
use futures_util::TryStreamExt;
use serde::Deserialize;
use serde_json::{json, Value};
use shared::AppError;
use sqlx::{PgConnection, Row};
use std::collections::{BTreeMap, BTreeSet};
use std::io::{Cursor, Write};
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::ZipWriter;

pub const PERMISSION: &str = "org.backup.download";

/// Never in an organisation's download: sign-in secrets, sessions, device and request keys, the internal queue.
const PRIVATE: &[&str] = &["user_credentials", "user_sessions", "user_devices", "devices", "idempotency_keys", "outbox_events"];

fn bucket() -> Option<String> {
    std::env::var("BACKUP_BUCKET").ok().filter(|b| !b.trim().is_empty())
}

/// Today in India (backups run after midnight IST and are named by that day).
fn today_ist() -> NaiveDate {
    (chrono::Utc::now() + chrono::Duration::minutes(330)).date_naive()
}

// ---------- Cloud Storage (JSON API, the service account's token from the metadata server) ----------

pub(crate) struct Gcs {
    http: reqwest::Client,
    token: String,
    bucket: String,
}

impl Gcs {
    pub(crate) async fn connect(bucket: String) -> anyhow::Result<Self> {
        #[derive(Deserialize)]
        struct Token {
            access_token: String,
        }
        let http = reqwest::Client::new();
        let t: Token = http
            .get("http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token")
            .header("Metadata-Flavor", "Google")
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        Ok(Self { http, token: t.access_token, bucket })
    }

    /// Object names hold only letters, digits, '-', '.' and '/'.
    fn enc(name: &str) -> String {
        name.replace('/', "%2F")
    }

    /// Adds the object unless one of that name exists (Ok(false)): backups are never replaced.
    pub(crate) async fn put_new(&self, name: &str, bytes: Vec<u8>, content_type: &str) -> anyhow::Result<bool> {
        let url = format!(
            "https://storage.googleapis.com/upload/storage/v1/b/{}/o?uploadType=media&ifGenerationMatch=0&name={}",
            self.bucket,
            Self::enc(name)
        );
        let r = self.http.post(url).bearer_auth(&self.token).header("content-type", content_type).body(bytes).send().await?;
        if r.status().as_u16() == 412 {
            return Ok(false);
        }
        r.error_for_status()?;
        Ok(true)
    }

    /// (name, size in bytes, created) of the objects under `prefix`.
    async fn list(&self, prefix: &str) -> anyhow::Result<Vec<(String, u64, String)>> {
        #[derive(Deserialize)]
        struct Obj {
            name: String,
            size: String,
            #[serde(rename = "timeCreated")]
            created: String,
        }
        #[derive(Deserialize)]
        struct Page {
            #[serde(default)]
            items: Vec<Obj>,
            #[serde(rename = "nextPageToken")]
            next: Option<String>,
        }
        let mut out = Vec::new();
        let mut page_token: Option<String> = None;
        loop {
            let mut url = format!("https://storage.googleapis.com/storage/v1/b/{}/o?prefix={}", self.bucket, Self::enc(prefix));
            if let Some(t) = &page_token {
                url.push_str(&format!("&pageToken={}", serde_urlencoded::to_string([("", t)])?.trim_start_matches('=')));
            }
            let p: Page = self.http.get(url).bearer_auth(&self.token).send().await?.error_for_status()?.json().await?;
            out.extend(p.items.into_iter().map(|o| (o.name, o.size.parse().unwrap_or(0), o.created)));
            match p.next {
                Some(t) => page_token = Some(t),
                None => break,
            }
        }
        Ok(out)
    }

    /// The object's bytes, or None if there is no such object.
    pub(crate) async fn get(&self, name: &str) -> anyhow::Result<Option<Vec<u8>>> {
        let url = format!("https://storage.googleapis.com/storage/v1/b/{}/o/{}?alt=media", self.bucket, Self::enc(name));
        let r = self.http.get(url).bearer_auth(&self.token).send().await?;
        if r.status().as_u16() == 404 {
            return Ok(None);
        }
        Ok(Some(r.error_for_status()?.bytes().await?.to_vec()))
    }
}

// ---------- building the zips ----------

/// Top-level tables of the `app` schema, parents before children (by foreign key), with whether each has org_id.
async fn app_tables(conn: &mut PgConnection) -> sqlx::Result<Vec<(String, bool)>> {
    let rows = sqlx::query(
        "WITH t AS (
           SELECT c.oid, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'app' AND c.relkind IN ('r', 'p') AND NOT c.relispartition)
         SELECT t.relname::text AS name,
                coalesce(array_agg(DISTINCT p.relname::text) FILTER (WHERE p.relname IS NOT NULL AND p.relname <> t.relname), '{}') AS parents,
                EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = t.oid AND a.attname = 'org_id' AND NOT a.attisdropped) AS has_org
         FROM t LEFT JOIN pg_constraint k ON k.conrelid = t.oid AND k.contype = 'f'
                LEFT JOIN t p ON p.oid = k.confrelid
         GROUP BY t.oid, t.relname",
    )
    .fetch_all(&mut *conn)
    .await?;
    let mut deps: BTreeMap<String, (BTreeSet<String>, bool)> = BTreeMap::new();
    for r in rows {
        let parents: Vec<String> = r.get("parents");
        deps.insert(r.get("name"), (parents.into_iter().collect(), r.get("has_org")));
    }
    let (mut order, mut done) = (Vec::new(), BTreeSet::new());
    while order.len() < deps.len() {
        let mut ready: Vec<&String> = deps.iter().filter(|(n, (p, _))| !done.contains(*n) && p.is_subset(&done)).map(|(n, _)| n).collect();
        if ready.is_empty() {
            // A cycle: take the rest as they are.
            ready = deps.keys().filter(|n| !done.contains(*n)).collect();
        }
        let ready: Vec<String> = ready.into_iter().cloned().collect();
        for n in ready {
            order.push((n.clone(), deps[&n].1));
            done.insert(n);
        }
    }
    Ok(order)
}

struct Zip {
    w: ZipWriter<Cursor<Vec<u8>>>,
    order: Vec<String>,
    rows: BTreeMap<String, u64>,
}

impl Zip {
    fn new() -> Self {
        Self { w: ZipWriter::new(Cursor::new(Vec::new())), order: Vec::new(), rows: BTreeMap::new() }
    }

    fn opts() -> SimpleFileOptions {
        SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated)
    }

    /// `<file>.csv` from a SELECT, written as it streams out of Postgres.
    async fn csv(&mut self, conn: &mut PgConnection, file: &str, select: &str) -> anyhow::Result<()> {
        self.w.start_file(format!("{file}.csv"), Self::opts())?;
        let mut lines = 0u64;
        let mut s = conn.copy_out_raw(&format!("COPY ({select}) TO STDOUT WITH (FORMAT csv, HEADER)")).await?;
        while let Some(chunk) = s.try_next().await? {
            lines += chunk.iter().filter(|b| **b == b'\n').count() as u64;
            self.w.write_all(&chunk)?;
        }
        self.order.push(file.to_string());
        // Minus the header; text with line breaks makes this approximate.
        self.rows.insert(file.to_string(), lines.saturating_sub(1));
        Ok(())
    }

    fn text(&mut self, file: &str, body: &str) -> anyhow::Result<()> {
        self.w.start_file(file, Self::opts())?;
        self.w.write_all(body.as_bytes())?;
        Ok(())
    }

    fn finish(mut self, manifest: Value) -> anyhow::Result<Vec<u8>> {
        let mut m = manifest;
        m["order"] = json!(self.order);
        m["approx_rows"] = json!(self.rows);
        self.w.start_file("manifest.json", Self::opts())?;
        self.w.write_all(serde_json::to_string_pretty(&m)?.as_bytes())?;
        Ok(self.w.finish()?.into_inner())
    }
}

fn readme(org_name: &str, day: NaiveDate) -> String {
    format!(
        "{org_name}: data backup of {day}\r\n\r\n\
         One CSV file per table (UTF-8, comma separated, first row = column names); open them in Excel or any\r\n\
         spreadsheet. Dates and times are in UTC. Ids link rows across files, e.g. employees.id = day_results.employee_id.\r\n\
         manifest.json lists the files in load order.\r\n\r\n\
         Sign-in passwords, PINs, authenticator secrets and sessions are not included.\r\n\
         HRMS keeps one backup a day for 14 days.\r\n"
    )
}

/// Nightly: the full copy and one zip per organisation, all from one snapshot. Returns what was written.
pub async fn run(s: &AppState) -> anyhow::Result<Value> {
    let bucket = bucket().ok_or_else(|| anyhow::anyhow!("BACKUP_BUCKET is not set"))?;
    let gcs = Gcs::connect(bucket).await?;
    let day = today_ist();
    let taken_at = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);

    let mut tx = s.pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY").execute(&mut *tx).await?;
    let version: i64 = sqlx::query_scalar("SELECT max(version) FROM public._sqlx_migrations").fetch_one(&mut *tx).await?;
    let tables = app_tables(&mut tx).await?;

    // Full copy (vendor only).
    let mut full = Zip::new();
    full.csv(&mut tx, "public._sqlx_migrations", "SELECT * FROM public._sqlx_migrations").await?;
    for (t, _) in &tables {
        full.csv(&mut tx, &format!("app.{t}"), &format!("SELECT * FROM app.\"{t}\"")).await?;
    }
    let bytes = full.finish(json!({ "env": "cloud", "taken_at": taken_at, "migration_version": version }))?;
    let full_size = bytes.len();
    let full_name = format!("full/{day}.zip");
    let full_new = gcs.put_new(&full_name, bytes, "application/zip").await?;

    // One zip per organisation.
    let orgs = sqlx::query("SELECT id, short_code, name FROM app.organisations ORDER BY short_code").fetch_all(&mut *tx).await?;
    let mut written = Vec::new();
    for o in orgs {
        let (id, code, name): (Uuid, String, String) = (o.get("id"), o.get("short_code"), o.get("name"));
        let mut z = Zip::new();
        z.text("README.txt", &readme(&name, day))?;
        z.csv(&mut tx, "organisation", &format!("SELECT * FROM app.organisations WHERE id = '{id}'")).await?;
        for (t, has_org) in &tables {
            if *has_org && !PRIVATE.contains(&t.as_str()) {
                z.csv(&mut tx, t, &format!("SELECT * FROM app.\"{t}\" WHERE org_id = '{id}'")).await?;
            }
        }
        let bytes = z.finish(json!({ "organisation": code, "date": day, "taken_at": taken_at, "migration_version": version }))?;
        let size = bytes.len();
        let new = gcs.put_new(&format!("orgs/{id}/{day}.zip"), bytes, "application/zip").await?;
        written.push(json!({ "organisation": code, "bytes": size, "new": new }));
    }
    tx.commit().await?;
    Ok(json!({ "date": day, "full": { "name": full_name, "bytes": full_size, "new": full_new }, "organisations": written }))
}

// ---------- the organisation's downloads ----------

fn storage_error(e: anyhow::Error) -> AppError {
    tracing::warn!(error = %e, "backup storage failed");
    AppError::new(502, "backup_storage", "Backups unavailable", "Backup storage could not be reached; try again shortly")
}

/// GET /v1/org/backups: this organisation's backups, newest first.
pub async fn list(ctx: Ctx) -> ApiResult<Json<Value>> {
    ctx.scope(PERMISSION)?;
    let org = ctx.org_id;
    ctx.commit().await?;
    let Some(bucket) = bucket() else {
        return Ok(Json(json!({ "configured": false, "items": [] })));
    };
    let gcs = Gcs::connect(bucket).await.map_err(storage_error)?;
    let prefix = format!("orgs/{org}/");
    let mut items: Vec<Value> = gcs
        .list(&prefix)
        .await
        .map_err(storage_error)?
        .into_iter()
        .filter_map(|(name, size, created)| {
            let date = name.strip_prefix(&prefix)?.strip_suffix(".zip")?.to_string();
            NaiveDate::parse_from_str(&date, "%Y-%m-%d").ok()?;
            Some(json!({ "date": date, "bytes": size, "created_at": created }))
        })
        .collect();
    items.sort_by(|a, b| b["date"].as_str().cmp(&a["date"].as_str()));
    Ok(Json(json!({ "configured": true, "keep_days": 14, "items": items })))
}

/// GET /v1/org/backups/{date}: that day's zip of this organisation's data. Audited.
pub async fn download(mut ctx: Ctx, Path(date): Path<String>) -> ApiResult<Response> {
    ctx.scope(PERMISSION)?;
    let missing = || AppError::new(404, "not_found", "No backup", "There is no backup for that day");
    let day = NaiveDate::parse_from_str(&date, "%Y-%m-%d").map_err(|_| missing())?;
    let bucket = bucket().ok_or_else(missing)?;
    let gcs = Gcs::connect(bucket).await.map_err(storage_error)?;
    let bytes = gcs.get(&format!("orgs/{}/{day}.zip", ctx.org_id)).await.map_err(storage_error)?.ok_or_else(missing)?;
    let code: String = sqlx::query_scalar("SELECT short_code FROM app.organisations WHERE id = $1")
        .bind(ctx.org_id)
        .fetch_optional(&mut *ctx.tx)
        .await?
        .unwrap_or_else(|| "hrms".into());
    let org = ctx.org_id;
    ctx.audit(PERMISSION, "organisation", org, None, Some(json!({ "backup_date": day })), None).await?;
    ctx.commit().await?;
    Ok((
        [
            (header::CONTENT_TYPE, "application/zip".to_string()),
            (header::CONTENT_DISPOSITION, format!("attachment; filename=\"{}-backup-{day}.zip\"", code.to_lowercase())),
        ],
        bytes,
    )
        .into_response())
}
