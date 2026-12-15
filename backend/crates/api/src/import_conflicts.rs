//! Attendance uploads against what is already recorded: which employee-days in the file clash with the punches,
//! corrections or reviews already there, and what the uploader chose to do about each.
//!
//! A day in the file is compared with the punches already counted for that employee on that date (device, app and
//! earlier imports not excluded, manual entries not voided), at the minute:
//! * Punches already there (same minute, or the same external id) are not added again, whatever the choice.
//! * Nothing new in the file for the day: nothing to do, no question.
//! * New punches, and the day had none, or only punches the file also has, with no HR correction or review: they
//!   are added, no question.
//! * New punches on a day that also has punches the file does not have, or that HR corrected (manual entry, day
//!   correction) or the Daily review already decided: a conflict. The upload stops and lists them; the uploader
//!   chooses per day:
//!   - `merge` — add the file's new punches and keep what is there;
//!   - `replace` — the file wins: the day's other punches stop counting (device punches excluded, manual entries
//!     and HR day corrections voided, each with the reason "Replaced by attendance import"), then the file's punches are added;
//!   - `skip` — leave the day as it is; the file's punches for it are not imported.
//!
//! Rows the check can't place (no employee_code or punch time, or an unknown code) go through untouched: the import
//! itself reports them.

use crate::ctx::Ctx;
use crate::error::ApiResult;
use chrono::NaiveDate;
use serde_json::{json, Value};
use shared::AppError;
use sqlx::Row;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use uuid::Uuid;

pub(crate) const CHOICES: [&str; 3] = ["merge", "replace", "skip"];

/// What the upload will do once checked.
pub(crate) struct Plan {
    /// Days that need the uploader's choice (empty once every one has one).
    pub conflicts: Vec<Value>,
    /// The rows to import, as punch-import CSV.
    pub csv: Vec<u8>,
    /// Days to clear before importing: employee, date, the external ids the file brings for it.
    pub replace: Vec<(Uuid, NaiveDate, Vec<String>)>,
    /// Counts for the summary: days merged / replaced / skipped, punches already there.
    pub summary: Value,
}

/// One existing punch of a day.
struct Have {
    minute: String,
    key: Option<String>,
    source: String,
}

fn col(head: &[String], name: &str) -> Option<usize> {
    head.iter().position(|h| h.trim().trim_end_matches('*').trim().to_lowercase().replace(' ', "_") == name)
}

/// `rows`: the punch-import rows (header first). `zone`: the organisation's main time zone, for dating existing
/// punches whose branch is unknown. `decisions`: "code|YYYY-MM-DD" → merge / replace / skip, from the uploader.
pub(crate) async fn plan(ctx: &mut Ctx, rows: &[Vec<String>], zone: &str, decisions: Option<&HashMap<String, String>>) -> ApiResult<Plan> {
    let head = rows.first().cloned().unwrap_or_default();
    let (c_code, c_time, c_key) = (col(&head, "employee_code"), col(&head, "punch_time"), col(&head, "external_id"));
    // (code, date) → rows of the file (index, minute, external id).
    let mut days: BTreeMap<(String, NaiveDate), Vec<(usize, String, String)>> = BTreeMap::new();
    if let (Some(cc), Some(ct)) = (c_code, c_time) {
        for (i, r) in rows.iter().enumerate().skip(1) {
            let code = r.get(cc).map(|s| s.trim()).unwrap_or("");
            let t = r.get(ct).map(|s| s.trim()).unwrap_or("");
            let (Some(d), Some(m)) = (t.get(..10).and_then(|d| d.parse::<NaiveDate>().ok()), t.get(11..16)) else { continue };
            if code.is_empty() {
                continue;
            }
            let key = c_key.and_then(|k| r.get(k)).map(|s| s.trim().to_string()).unwrap_or_default();
            days.entry((code.to_string(), d)).or_default().push((i, m.to_string(), key));
        }
    }
    let codes: Vec<String> = days.keys().map(|(c, _)| c.clone()).collect::<BTreeSet<_>>().into_iter().collect();
    let emps: HashMap<String, (Uuid, String)> = sqlx::query("SELECT id, employee_code, full_name FROM app.employees WHERE employee_code = ANY($1)")
        .bind(&codes)
        .fetch_all(&mut *ctx.tx)
        .await?
        .into_iter()
        .map(|r| (r.get::<String, _>("employee_code"), (r.get::<Uuid, _>("id"), r.get::<String, _>("full_name"))))
        .collect();
    let pairs: Vec<(Uuid, NaiveDate)> = days.keys().filter_map(|(c, d)| emps.get(c).map(|e| (e.0, *d))).collect();
    let (pe, pd): (Vec<Uuid>, Vec<NaiveDate>) = pairs.iter().cloned().unzip();

    // What each day already has: counted raw punches and live manual entries, by local minute.
    let mut have: HashMap<(Uuid, NaiveDate), Vec<Have>> = HashMap::new();
    for r in sqlx::query(
        "WITH want AS (SELECT * FROM unnest($1::uuid[], $2::date[]) AS w(emp, d))
         SELECT w.emp, w.d, to_char(p.punched_at AT TIME ZONE coalesce(b.time_zone, $3), 'HH24:MI') AS m, p.idempotency_key AS k, p.source::text AS src
           FROM want w JOIN app.raw_punches p ON p.employee_id = w.emp AND p.punched_at >= w.d - 1 AND p.punched_at < w.d + 2
           LEFT JOIN app.branches b ON b.id = p.branch_id
          WHERE (p.punched_at AT TIME ZONE coalesce(b.time_zone, $3))::date = w.d
            AND NOT coalesce((SELECT a.kind = 'exclude' FROM app.punch_adjudications a WHERE a.punch_id = p.id AND a.kind IN ('exclude', 'include')
                              ORDER BY a.created_at DESC LIMIT 1), false)
         UNION ALL
         SELECT w.emp, w.d, to_char(m.punched_at AT TIME ZONE coalesce(b.time_zone, $3), 'HH24:MI'), NULL, 'manual'
           FROM want w JOIN app.manual_punches m ON m.employee_id = w.emp AND m.voided_at IS NULL AND m.punched_at >= w.d - 1 AND m.punched_at < w.d + 2
           LEFT JOIN app.branches b ON b.id = m.branch_id
          WHERE (m.punched_at AT TIME ZONE coalesce(b.time_zone, $3))::date = w.d",
    )
    .bind(&pe)
    .bind(&pd)
    .bind(zone)
    .fetch_all(&mut *ctx.tx)
    .await?
    {
        have.entry((r.get("emp"), r.get("d"))).or_default().push(Have { minute: r.get("m"), key: r.get("k"), source: r.get("src") });
    }
    // Days HR corrected, and days the Daily review decided.
    let mut corrected: HashSet<(Uuid, NaiveDate)> = HashSet::new();
    for r in sqlx::query(
        "SELECT o.employee_id, o.work_date FROM unnest($1::uuid[], $2::date[]) AS w(emp, d)
           JOIN app.day_overrides o ON o.employee_id = w.emp AND o.work_date = w.d AND o.voided_at IS NULL",
    )
    .bind(&pe)
    .bind(&pd)
    .fetch_all(&mut *ctx.tx)
    .await?
    {
        corrected.insert((r.get(0), r.get(1)));
    }
    let mut reviewed: HashMap<(Uuid, NaiveDate), String> = HashMap::new();
    for r in sqlx::query(
        "SELECT x.employee_id, x.work_date, x.outcome FROM unnest($1::uuid[], $2::date[]) AS w(emp, d)
           JOIN app.day_reviews x ON x.employee_id = w.emp AND x.work_date = w.d AND x.superseded_at IS NULL",
    )
    .bind(&pe)
    .bind(&pd)
    .fetch_all(&mut *ctx.tx)
    .await?
    {
        reviewed.insert((r.get(0), r.get(1)), r.get(2));
    }

    let mut drop: HashSet<usize> = HashSet::new();
    let (mut conflicts, mut replace) = (Vec::new(), Vec::new());
    let (mut merged, mut replaced, mut skipped, mut present) = (0, 0, 0, 0);
    for ((code, d), file) in &days {
        let Some((emp, name)) = emps.get(code) else { continue };
        let there = have.get(&(*emp, *d)).map(Vec::as_slice).unwrap_or(&[]);
        let minutes: HashSet<&str> = there.iter().map(|h| h.minute.as_str()).collect();
        let keys: HashSet<&str> = there.iter().filter_map(|h| h.key.as_deref()).collect();
        let new: Vec<&(usize, String, String)> = file.iter().filter(|(_, m, k)| !minutes.contains(m.as_str()) && !keys.contains(k.as_str())).collect();
        let file_minutes: HashSet<&str> = file.iter().map(|(_, m, _)| m.as_str()).collect();
        let others: Vec<&Have> = there.iter().filter(|h| !file_minutes.contains(h.minute.as_str())).collect();
        let manual = there.iter().any(|h| h.source == "manual");
        let fixed = corrected.contains(&(*emp, *d));
        let review = reviewed.get(&(*emp, *d));
        present += file.len() - new.len();
        let conflict = !new.is_empty() && (!others.is_empty() || manual || fixed || review.is_some());
        let id = format!("{code}|{d}");
        let choice = if conflict { decisions.and_then(|m| m.get(&id)).map(String::as_str) } else { Some("merge") };
        match choice {
            None => {
                let mut existing: Vec<Value> = there.iter().map(|h| json!({ "time": h.minute, "source": h.source })).collect();
                existing.sort_by(|a, b| a["time"].as_str().cmp(&b["time"].as_str()));
                let mut file_times: Vec<&str> = file_minutes.iter().copied().collect();
                file_times.sort();
                let mut why = Vec::new();
                if !others.is_empty() {
                    why.push("different_punches");
                }
                if manual {
                    why.push("manual_entry");
                }
                if fixed {
                    why.push("hr_correction");
                }
                if review.is_some() {
                    why.push("reviewed");
                }
                conflicts.push(json!({
                    "id": id, "employee": { "id": emp, "employee_code": code, "full_name": name }, "date": d,
                    "file": file_times, "existing": existing, "reasons": why, "review": review,
                    "suggested": if manual || fixed { "skip" } else { "merge" },
                }));
            }
            Some("skip") => {
                skipped += 1;
                drop.extend(file.iter().map(|(i, _, _)| *i));
            }
            Some("replace") => {
                replaced += 1;
                replace.push((*emp, *d, file.iter().map(|(_, _, k)| k.clone()).collect()));
            }
            Some(_) => {
                if !new.is_empty() && conflict {
                    merged += 1;
                }
                // Same minute already recorded under another id: not added twice.
                drop.extend(file.iter().filter(|(_, m, k)| minutes.contains(m.as_str()) && !keys.contains(k.as_str())).map(|(i, _, _)| *i));
            }
        }
    }
    let mut w = csv::Writer::from_writer(Vec::new());
    for (i, r) in rows.iter().enumerate() {
        if !drop.contains(&i) {
            w.write_record(r).map_err(|_| AppError::internal())?;
        }
    }
    let csv = w.into_inner().map_err(|_| AppError::internal())?;
    let dates: BTreeSet<NaiveDate> = days.keys().map(|(_, d)| *d).collect();
    let summary = json!({
        "days": days.len(), "dates": dates, "merged": merged, "replaced": replaced, "skipped": skipped,
        "already_there": present, "unknown_codes": codes.iter().filter(|c| !emps.contains_key(*c)).count(),
    });
    Ok(Plan { conflicts, csv, replace, summary })
}

/// The file wins for these days: the punches it doesn't bring stop counting.
pub(crate) async fn clear_days(ctx: &mut Ctx, zone: &str, days: &[(Uuid, NaiveDate, Vec<String>)]) -> ApiResult<()> {
    const REASON: &str = "Replaced by attendance import";
    for (emp, d, keys) in days {
        sqlx::query(
            "INSERT INTO app.punch_adjudications (org_id, punch_id, punched_at, employee_id, kind, origin, reason)
             SELECT p.org_id, p.id, p.punched_at, p.employee_id, 'exclude', 'hr', $4
             FROM app.raw_punches p LEFT JOIN app.branches b ON b.id = p.branch_id
             WHERE p.employee_id = $1 AND p.punched_at >= $2::date - 1 AND p.punched_at < $2::date + 2
               AND (p.punched_at AT TIME ZONE coalesce(b.time_zone, $5))::date = $2
               AND NOT (coalesce(p.idempotency_key, '') = ANY($3))
               AND NOT coalesce((SELECT a.kind = 'exclude' FROM app.punch_adjudications a WHERE a.punch_id = p.id AND a.kind IN ('exclude', 'include')
                                 ORDER BY a.created_at DESC LIMIT 1), false)",
        )
        .bind(emp)
        .bind(d)
        .bind(keys)
        .bind(REASON)
        .bind(zone)
        .execute(&mut *ctx.tx)
        .await?;
        sqlx::query(
            "UPDATE app.manual_punches m SET voided_at = now(), voided_by = $3, void_reason = $4
             FROM app.branches b WHERE b.id = m.branch_id AND m.employee_id = $1 AND m.voided_at IS NULL
               AND (m.punched_at AT TIME ZONE b.time_zone)::date = $2",
        )
        .bind(emp)
        .bind(d)
        .bind(ctx.user_id)
        .bind(REASON)
        .execute(&mut *ctx.tx)
        .await?;
        sqlx::query(
            "UPDATE app.day_overrides SET voided_at = now(), voided_by = $3, void_reason = $4
             WHERE employee_id = $1 AND work_date = $2 AND voided_at IS NULL",
        )
        .bind(emp)
        .bind(d)
        .bind(ctx.user_id)
        .bind(REASON)
        .execute(&mut *ctx.tx)
        .await?;
        ctx.audit("attendance.punch.import", "employee", *emp, None, Some(json!({ "replaced_day": d })), Some(REASON)).await?;
        // The file may bring only punches already there, so the day is recalculated here as well.
        let org = ctx.org_id;
        ctx.event("RecalculationRequested", "organisation", org, json!({ "employee_ids": [emp], "from": d, "to": d, "reason": "attendance import replaced the day" })).await?;
    }
    Ok(())
}
