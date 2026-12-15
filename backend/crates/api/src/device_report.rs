//! Biometric device "Total Punches Report" exports (Oneway's report, as Aruvi gets it), read straight into the punch import.
//!
//! The device's own report is uploaded as it is; nothing is cleaned by hand or saved as a second copy. It is turned
//! into the punch-import rows (external_id, punch_time, employee_code) in memory, then imported like any other file.
//!
//! What the report looks like, and how it is read:
//! * Title, OUTLET / COMPANY lines, repeated header rows and "… TOTAL" rows are mixed in with the data: only rows
//!   whose first cell is a date (YYYY-MM-DD) are read.
//! * An employee is listed under every outlet device they are enrolled on. "LEAVE" there means "no punch at this
//!   outlet", not leave, so those rows add nothing; the app works out absence from the shift.
//! * The PUNCHES cell ("05:09, 22:20, 22:31") holds every punch of the day at that outlet. The same minute twice for
//!   the same employee and day (e.g. at two outlets) is kept once.
//! * The device's Shift / Start / End columns are its own default (GENERAL 04:00–23:59) and are ignored: the app
//!   detects the shift from the punches.
//! * external_id = DEV-<code>-<yyyymmdd>-<hhmm>, so uploading the same day again adds no duplicate punches.
//! * The Outlet is matched to a branch by short code or by name, ignoring case, spaces and punctuation
//!   ("TOWN - A4" = "Town (A4)"), so the punch is recorded at that branch. An outlet that matches no branch leaves
//!   the branch blank: the punch then counts at the employee's master branch.

use shared::AppError;
use std::collections::{BTreeMap, BTreeSet};

const NEEDED: [&str; 4] = ["date", "outlet", "code", "punches"];

/// Where the needed columns are, if this is a device report: a row (in the first 30) with Date, Outlet, Code and
/// PUNCHES headers.
fn header(rows: &[Vec<String>]) -> Option<(usize, [usize; 4])> {
    rows.iter().take(30).enumerate().find_map(|(n, r)| {
        let low: Vec<String> = r.iter().map(|c| c.trim().to_lowercase()).collect();
        let mut at = [0; 4];
        for (i, want) in NEEDED.iter().enumerate() {
            at[i] = low.iter().position(|c| c == want)?;
        }
        Some((n, at))
    })
}

pub(crate) fn is_device_report(rows: &[Vec<String>]) -> bool {
    header(rows).is_some()
}

fn is_date(s: &str) -> bool {
    let b = s.as_bytes();
    s.len() == 10 && b[4] == b'-' && b[7] == b'-' && s.chars().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit())
}

/// "5:09" or "05:09" → "05:09"; anything else is not a time.
fn hhmm(t: &str) -> Option<String> {
    let (h, m) = t.trim().split_once(':')?;
    let (h, m): (u32, u32) = (h.parse().ok()?, m.get(..2)?.parse().ok()?);
    (h < 24 && m < 60).then(|| format!("{h:02}:{m:02}"))
}

pub(crate) struct Converted {
    pub csv: Vec<u8>,
    pub punches: usize,
    pub employees: usize,
    /// Outlets that matched no branch (their punches go to the master branch).
    pub unmatched: Vec<String>,
    /// First and last date with a punch.
    pub from: Option<String>,
    pub to: Option<String>,
}

fn squash(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// The branch short code an outlet name stands for, from (short_code, name) pairs.
fn branch_for(outlet: &str, branches: &[(String, String)]) -> Option<String> {
    let o = squash(outlet);
    (!o.is_empty()).then(|| branches.iter().find(|(code, name)| squash(code) == o || squash(name) == o).map(|(c, _)| c.clone())).flatten()
}

/// The report as punch-import CSV. `offset` is the local UTC offset the device times are in, e.g. "+05:30";
/// `branches` are the organisation's (short_code, name) pairs.
pub(crate) fn to_punch_csv(rows: &[Vec<String>], offset: &str, branches: &[(String, String)]) -> Result<Converted, AppError> {
    let bad = |m: String| AppError::unprocessable("wrong_template", "Device report not readable", m);
    let (head, [c_date, c_outlet, c_code, c_punch]) = header(rows).ok_or_else(|| bad("The column header row was not found".into()))?;
    // (date, code) -> minute punched -> branch short code ("" = master branch). The first outlet listed keeps a minute.
    let mut days: BTreeMap<(String, String), BTreeMap<String, String>> = BTreeMap::new();
    let mut unmatched = BTreeSet::new();
    for (i, r) in rows.iter().enumerate().skip(head + 1) {
        let cell = |c: usize| r.get(c).map(|s| s.trim()).unwrap_or("");
        let date = cell(c_date);
        if !is_date(date) {
            continue; // title, outlet, total or repeated header row
        }
        let code = cell(c_code);
        if code.is_empty() {
            return Err(bad(format!("Row {}: the employee code is empty", i + 1)));
        }
        let punches = cell(c_punch);
        let set = days.entry((date.to_string(), code.to_string())).or_default();
        if punches.is_empty() || punches.eq_ignore_ascii_case("leave") {
            continue;
        }
        let outlet = cell(c_outlet);
        let branch = branch_for(outlet, branches).unwrap_or_else(|| {
            unmatched.insert(outlet.to_string());
            String::new()
        });
        for t in punches.split(',').map(str::trim).filter(|t| !t.is_empty()) {
            let m = hhmm(t).ok_or_else(|| bad(format!("Row {}: \"{t}\" is not a time", i + 1)))?;
            set.entry(m).or_insert_with(|| branch.clone());
        }
    }
    let mut w = csv::Writer::from_writer(Vec::new());
    w.write_record(["external_id", "punch_time", "employee_code", "branch"]).map_err(|_| AppError::internal())?;
    let mut punches = 0;
    let mut employees = BTreeSet::new();
    for ((date, code), times) in &days {
        for (t, branch) in times {
            let id = format!("DEV-{code}-{}-{}", date.replace('-', ""), t.replace(':', ""));
            w.write_record([id, format!("{date}T{t}:00{offset}"), code.clone(), branch.clone()]).map_err(|_| AppError::internal())?;
            punches += 1;
            employees.insert(code);
        }
    }
    if punches == 0 {
        return Err(bad("The report has no punches".into()));
    }
    let csv = w.into_inner().map_err(|_| AppError::internal())?;
    let dates: BTreeSet<&String> = days.iter().filter(|(_, t)| !t.is_empty()).map(|((d, _), _)| d).collect();
    let (from, to) = (dates.first().map(|d| d.to_string()), dates.last().map(|d| d.to_string()));
    Ok(Converted { csv, punches, employees: employees.len(), unmatched: unmatched.into_iter().collect(), from, to })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(cells: &[&str]) -> Vec<String> {
        cells.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn reads_device_report() {
        let rows = vec![
            r(&["Total Punches Report"]),
            r(&["Date", "Outlet", "Code", "Name", "Shift", "PUNCHES"]),
            r(&["OUTLET : TOWN"]),
            r(&["2026-12-01", "TOWN", "4062", "Dhanush", "GENERAL", "05:09, 9:30"]),
            r(&["2026-12-01", "TOWN", "17", "Ravi", "GENERAL", "LEAVE"]),
            r(&["TOWN TOTAL"]),
            r(&["2026-12-01", "KTC", "4062", "Dhanush", "GENERAL", "09:30, 22:20"]),
        ];
        assert!(is_device_report(&rows));
        let branches = vec![("TWN".to_string(), "Town".to_string()), ("KTC".to_string(), "K.T.C".to_string())];
        let c = to_punch_csv(&rows, "+05:30", &branches).unwrap();
        let text = String::from_utf8(c.csv).unwrap();
        assert_eq!(c.punches, 3);
        assert_eq!(c.employees, 1);
        assert!(c.unmatched.is_empty());
        assert!(text.contains("DEV-4062-20261201-0509,2026-12-01T05:09:00+05:30,4062,TWN"));
        assert!(text.contains("DEV-4062-20261201-0930,2026-12-01T09:30:00+05:30,4062,TWN")); // first outlet keeps the minute
        assert!(text.contains("DEV-4062-20261201-2220,2026-12-01T22:20:00+05:30,4062,KTC"));
        assert!(!text.contains(",17\n"));
    }

    #[test]
    fn outlet_names_match_branches() {
        let b = vec![("TWN".to_string(), "Town (A4)".to_string()), ("NBS".to_string(), "New Busstand".to_string())];
        assert_eq!(branch_for("TOWN - A4", &b).as_deref(), Some("TWN"));
        assert_eq!(branch_for("NEW BUSSTAND", &b).as_deref(), Some("NBS"));
        assert_eq!(branch_for("nbs", &b).as_deref(), Some("NBS"));
        assert_eq!(branch_for("MADURAI", &b), None);
    }

    #[test]
    fn not_a_device_report() {
        assert!(!is_device_report(&[r(&["external_id", "punch_time", "employee_code"])]));
    }
}
