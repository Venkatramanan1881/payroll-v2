//! Attendance files in whatever layout the device or the client's software exports, recognised and read into the
//! punch import. The file is read as it is, in memory; nothing is cleaned by hand or kept as a second copy.
//!
//! Layouts recognised (the first that fits wins):
//! * `template` — the app's own punch columns (external_id, punch_time, …): imported as it is, not converted.
//! * `device_report` — the biometric device's "Total Punches Report" (see `device_report`).
//! * `punch_log` — one row per punch: an employee code and the punch date-time (one column, or a date column and
//!   a time column), with an optional In/Out column and an optional branch / location column.
//! * `log_by_date` — a log whose rows hold only the time, under a "Date: 2026-12-20" line that starts each day's
//!   block ("Log Records Report (Date Wise)": Log Date, Employee Code, Employee Name, Direction, DeviceName).
//! * `daily_in_out` — one row per employee and day: a date, then In and Out times (In 1 / Out 1 / In 2 / … too).
//!   An Out earlier than its In is on the next day (night shift).
//! * `essl_daily` — eSSL's Daily Attendance (Summary) Report, usually an .xls: one block per employee, an
//!   "Employee Code: 1" line then Date / InTime / OutTime / Shift / Status rows. Read like a daily in / out report.
//! * `petpooja_shift_wise` — Petpooja's shift wise attendance: Employee ID, Date, … First Punch, Last Punch (the
//!   shift's own From / To and break columns are not punches and are ignored). A daily in / out report.
//! * `daily_punches` — one row per employee and day with every punch of the day in one cell ("09:02, 13:10 …").
//! * `monthly_grid` — one row per employee, one column per day of the month (headed 1…31 or by date) holding that
//!   day's punch times ("09:02 18:10", one per line, …). Status words in the cells (P, A, WO …) are ignored. With
//!   day numbers as headers the month and year are taken from the title rows above ("December 2026",
//!   "01/12/2026 to 31/12/2026").
//!
//! Header names are matched loosely (case, spaces and punctuation ignored, common synonyms: Emp Code, Employee ID,
//! Enroll No, Punch Time, Log Date, In Time, Check Out …). Rows that are not data (titles, totals, repeated
//! headers, blank codes or dates) are skipped. Dates are read day first (08/12/2026 is 8 December), as Indian
//! exports write them; ISO dates and Excel date cells are read as they are.
//!
//! Every sheet of a workbook is read (some devices export one sheet per department); the layout is recognised on each.
//!
//! Every converted punch gets external_id DEV-<code>-<yyyymmdd>-<hhmm> (the same as the device report), so the same
//! punches uploaded again, in this or any other layout, add no duplicates.

use crate::device_report;
use chrono::{Datelike, Duration, NaiveDate, NaiveDateTime, NaiveTime, Timelike};
use serde_json::{json, Value};
use shared::AppError;
use std::collections::{BTreeMap, BTreeSet};

/// A file turned into punch-import CSV, with what was recognised (kept on the import as `source`).
pub(crate) struct Detected {
    pub csv: Vec<u8>,
    pub source: Value,
}

const TEMPLATE: [&str; 9] = ["external_id", "punch_time", "employee_code", "enrolment_id", "device_serial", "direction", "latitude", "longitude", "branch"];

fn squash(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

// ---------- header synonyms ----------

const CODE: &[&str] = &[
    "employeecode", "empcode", "ecode", "code", "employeeid", "empid", "employeeno", "empno", "staffcode", "staffid", "staffno",
    "enrollno", "enrollid", "enrollmentno", "enrolmentno", "userid", "badgeno", "badge", "cardno", "acno", "idno", "id", "personid", "workerid",
    "payrollno", "payrollid", "employee", "emp",
];
const DATETIME: &[&str] = &[
    "punchtime", "punchdatetime", "datetime", "logtime", "logdatetime", "attendancetime", "atttime", "checktime", "timestamp", "punch",
    "swipetime", "transactiontime", "eventtime", "recordtime", "clocktime", "attendancedatetime",
];
const DATE: &[&str] = &["date", "attdate", "attendancedate", "punchdate", "logdate", "workdate", "day", "transactiondate", "swipedate", "shiftdate", "dated"];
const TIME: &[&str] = &["time", "punchtime", "logtime", "swipetime", "checktime", "atttime"];
const DIRECTION: &[&str] = &["direction", "inout", "io", "checktype", "punchtype", "type", "status", "mode", "inoutmode", "punchstate", "attstate", "entryexit"];
const BRANCH: &[&str] = &["branch", "outlet", "location", "site", "store", "office", "unit", "devicelocation", "devicename", "terminal", "area", "branchname", "locationname"];
const PUNCHES: &[&str] = &["punches", "punchrecords", "allpunches", "punchdetails", "logs", "punchlog", "inouttimes", "times", "punchtimes", "records"];
const IN_HEADS: &[&str] = &["in", "intime", "firstpunch", "firstintime", "checkin", "firstin", "inpunch", "timein", "punchin", "clockin", "entrytime", "arrival", "arrivaltime"];
const OUT_HEADS: &[&str] = &["out", "outtime", "lastpunch", "lastouttime", "checkout", "lastout", "outpunch", "timeout", "punchout", "clockout", "exittime", "departure", "departuretime"];

fn find(head: &[String], names: &[&str]) -> Option<usize> {
    // The earliest synonym in the list wins (so "Employee Code" beats a plain "Employee" name column).
    names.iter().find_map(|n| head.iter().position(|h| h == n))
}

/// In / Out columns, paired in order: "In", "Out", or numbered "In1", "Out 1", "In Time 2" … Returns (in, out) pairs.
fn in_out_cols(head: &[String]) -> Vec<(Option<usize>, Option<usize>)> {
    let strip = |h: &str, set: &[&str]| -> Option<u32> {
        let digits: String = h.chars().filter(|c| c.is_ascii_digit()).collect();
        let base: String = h.chars().filter(|c| !c.is_ascii_digit()).collect();
        set.contains(&base.as_str()).then(|| digits.parse().unwrap_or(1))
    };
    let mut by: BTreeMap<u32, (Option<usize>, Option<usize>)> = BTreeMap::new();
    for (i, h) in head.iter().enumerate() {
        if let Some(n) = strip(h, IN_HEADS) {
            by.entry(n).or_default().0.get_or_insert(i);
        } else if let Some(n) = strip(h, OUT_HEADS) {
            by.entry(n).or_default().1.get_or_insert(i);
        }
    }
    by.into_values().collect()
}

// ---------- values ----------

const MONTHS: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

fn month_word(s: &str) -> Option<u32> {
    let s = s.to_lowercase();
    (s.len() >= 3).then(|| MONTHS.iter().position(|m| s.starts_with(m)).map(|i| i as u32 + 1)).flatten()
}

fn year(y: &str) -> Option<i32> {
    let n: i32 = y.parse().ok()?;
    match y.len() {
        4 => Some(n),
        2 => Some(2000 + n),
        _ => None,
    }
}

/// A date: 2026-12-08, 2026/12/08, 08-12-2026, 08/12/26, 08.12.2026, 08-Dec-2026, 8 Dec 2026, Dec 8 2026 (day first
/// when it is not ISO). A trailing weekday or time is ignored by the callers that split it off.
pub(crate) fn date(s: &str) -> Option<NaiveDate> {
    let parts: Vec<&str> = s.trim().split(|c: char| c == '-' || c == '/' || c == '.' || c == ' ' || c == ',').filter(|p| !p.is_empty()).collect();
    if parts.len() < 3 {
        return None;
    }
    let (a, b, c) = (parts[0], parts[1], parts[2]);
    let num = |x: &str| x.parse::<u32>().ok();
    if a.len() == 4 {
        return NaiveDate::from_ymd_opt(year(a)?, num(b).or_else(|| month_word(b))?, num(c)?);
    }
    if let Some(m) = month_word(a) {
        return NaiveDate::from_ymd_opt(year(c)?, m, num(b)?);
    }
    NaiveDate::from_ymd_opt(year(c)?, num(b).or_else(|| month_word(b))?, num(a)?)
}

/// A clock time: 9:05, 09:05:33, 9:05 AM, 09:05PM, 21.05 (dots only when `dots`). Seconds are dropped.
pub(crate) fn time(s: &str, dots: bool) -> Option<NaiveTime> {
    let t = s.trim().to_lowercase();
    let (t, pm) = if let Some(x) = t.strip_suffix("pm") { (x.trim().to_string(), Some(true)) } else if let Some(x) = t.strip_suffix("am") { (x.trim().to_string(), Some(false)) } else { (t, None) };
    let sep = if t.contains(':') { ':' } else if dots && t.contains('.') { '.' } else { return None };
    let mut it = t.split(sep);
    let h: u32 = it.next()?.trim().parse().ok()?;
    let m = it.next()?.trim();
    if m.len() != 2 {
        return None;
    }
    let m: u32 = m.parse().ok()?;
    if let Some(sec) = it.next() {
        sec.trim().get(..2)?.parse::<u32>().ok()?;
    }
    let h = match pm {
        Some(true) if h < 12 => h + 12,
        Some(false) if h == 12 => 0,
        Some(_) if h > 12 => return None,
        _ => h,
    };
    NaiveTime::from_hms_opt(h, m, 0)
}

/// A date and time in one cell: "2026-12-08 09:05", "08/12/2026 9:05 AM", "2026-12-08T09:05:00", "09:05 08-12-2026".
pub(crate) fn date_time(s: &str) -> Option<NaiveDateTime> {
    let s = s.trim().replace('T', " ");
    let words: Vec<&str> = s.split_whitespace().collect();
    for cut in 1..words.len() {
        let (a, b) = (words[..cut].join(" "), words[cut..].join(" "));
        if let (Some(d), Some(t)) = (date(&a), time(&b, false)) {
            return Some(d.and_time(t));
        }
        if let (Some(t), Some(d)) = (time(&a, false), date(&b)) {
            return Some(d.and_time(t));
        }
    }
    None
}

/// Every clock time in a cell holding several ("09:02, 13:10 / 18:15", one per line …); words like P, A, WO are skipped.
fn times_in(s: &str) -> Vec<NaiveTime> {
    let words: Vec<&str> = s.split(|c: char| c.is_whitespace() || ",;|/-()[]".contains(c)).filter(|w| !w.is_empty()).collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < words.len() {
        // "9:05 AM" spread over two words.
        if let Some(next) = words.get(i + 1).filter(|n| n.eq_ignore_ascii_case("am") || n.eq_ignore_ascii_case("pm")) {
            if let Some(t) = time(&format!("{}{}", words[i], next), false) {
                out.push(t);
                i += 2;
                continue;
            }
        }
        if let Some(t) = time(words[i], false) {
            out.push(t);
        }
        i += 1;
    }
    out
}

/// "IN", "Check In", "I", "0", "C/In", "Entry" → in; "OUT", "O", "1", "C/Out", "Exit" → out; anything else: unknown.
fn direction(s: &str) -> Option<&'static str> {
    match squash(s).as_str() {
        "in" | "i" | "checkin" | "cin" | "0" | "entry" | "clockin" | "punchin" | "login" => Some("in"),
        "out" | "o" | "checkout" | "cout" | "1" | "exit" | "clockout" | "punchout" | "logout" => Some("out"),
        _ => None,
    }
}

// ---------- detection ----------

/// One punch read from the file.
struct Punch {
    code: String,
    at: NaiveDateTime,
    dir: Option<&'static str>,
    branch: Option<String>,
}

enum Layout {
    Log { code: usize, at: Either, dir: Option<usize>, branch: Option<usize> },
    /// `code` None: the file is in blocks, one per employee, each under an "Employee Code: 123" line (eSSL).
    InOut { code: Option<usize>, date: usize, pairs: Vec<(Option<usize>, Option<usize>)>, branch: Option<usize> },
    DayList { code: usize, date: usize, punches: usize, branch: Option<usize> },
    Grid { code: usize, days: Vec<(usize, NaiveDate)>, branch: Option<usize> },
}

enum Either {
    One(usize),
    Split(usize, usize),
    /// A time column; the date is the last "Date:" line above the row.
    Above(usize),
}

/// The date a "Date: 2026-12-20" line gives (the first non-empty cell after a cell reading just "Date"), if this row is one.
fn date_line(r: &[String]) -> Option<NaiveDate> {
    let at = r.iter().position(|c| squash(c) == "date")?;
    r.iter().skip(at + 1).map(|c| c.trim()).find(|c| !c.is_empty()).and_then(|v| date(v).or_else(|| date_time(v).map(|x| x.date())))
}

/// How many of the data rows below `head` have a readable value in column `c`.
fn readable(rows: &[Vec<String>], head: usize, c: usize, f: impl Fn(&str) -> bool) -> usize {
    rows.iter().skip(head + 1).take(200).filter(|r| r.get(c).is_some_and(|v| f(v))).count()
}

/// Month and year named in the title rows above a grid ("December 2026", "Dec-2026", "01/12/2026 To 31/12/2026").
fn month_above(rows: &[Vec<String>], head: usize) -> Option<(i32, u32)> {
    for r in rows.iter().take(head + 1) {
        for cell in r {
            let words: Vec<&str> = cell.split(|c: char| c.is_whitespace() || c == ',' || c == ':').filter(|w| !w.is_empty()).collect();
            for (i, w) in words.iter().enumerate() {
                if let Some(d) = date(w) {
                    return Some((d.year(), d.month()));
                }
                // "December 2026", "Dec-2026", "12/2026"
                let w2 = w.replace(['-', '/', '.'], " ");
                let sub: Vec<&str> = w2.split_whitespace().collect();
                let pair = if sub.len() == 2 { Some((sub[0], sub[1])) } else { words.get(i + 1).map(|n| (*w, *n)) };
                if let Some((m, y)) = pair {
                    if let (Some(m), Some(y)) = (month_word(m).or_else(|| m.parse().ok().filter(|m| (1..=12).contains(m))), year(y)) {
                        return Some((y, m));
                    }
                }
            }
        }
    }
    None
}

/// The employee code an "Employee Code: 123" line gives (the first non-empty cell after the label), if this row is one.
fn block_code(r: &[String]) -> Option<String> {
    let at = r.iter().position(|c| matches!(squash(c).as_str(), "employeecode" | "empcode" | "employeeid" | "empid" | "ecode" | "employeeno" | "enrollno" | "userid"))?;
    let v = r.iter().skip(at + 1).map(|c| c.trim()).find(|c| !c.is_empty())?;
    Some(v.strip_suffix(".0").unwrap_or(v).to_string())
}

fn layout(rows: &[Vec<String>]) -> Option<(usize, Layout)> {
    for (n, r) in rows.iter().take(40).enumerate() {
        let head: Vec<String> = r.iter().map(|c| squash(c)).collect();
        // Blocks per employee: a Date / In / Out header with no code column, under an "Employee Code:" line.
        if find(&head, CODE).is_none() && rows[..n].iter().any(|x| block_code(x).is_some()) {
            if let Some(date_col) = find(&head, DATE) {
                let pairs = in_out_cols(&head);
                if pairs.iter().any(|(i, o)| i.is_some() || o.is_some()) {
                    return Some((n, Layout::InOut { code: None, date: date_col, pairs, branch: find(&head, BRANCH) }));
                }
            }
        }
        let Some(code) = find(&head, CODE) else { continue };
        let branch = find(&head, BRANCH);
        let ok = |c: usize, f: fn(&str) -> bool| readable(rows, n, c, f) > 0;

        // Monthly grid: seven or more day columns (1…31, or dates).
        let numbered: Vec<(usize, u32)> = r.iter().enumerate().filter_map(|(i, c)| c.trim().parse::<u32>().ok().filter(|d| (1..=31).contains(d)).map(|d| (i, d))).collect();
        let dated: Vec<(usize, NaiveDate)> = r.iter().enumerate().filter(|(i, _)| *i != code).filter_map(|(i, c)| date(c.split_whitespace().next().unwrap_or("")).map(|d| (i, d))).collect();
        if dated.len() >= 7 {
            return Some((n, Layout::Grid { code, days: dated, branch }));
        }
        if numbered.len() >= 7 {
            if let Some((y, m)) = month_above(rows, n) {
                let days = numbered.into_iter().filter_map(|(i, d)| NaiveDate::from_ymd_opt(y, m, d).map(|x| (i, x))).collect();
                return Some((n, Layout::Grid { code, days, branch }));
            }
        }

        let date_col = find(&head, DATE).filter(|c| ok(*c, |v| date(v).or_else(|| date_time(v).map(|x| x.date())).is_some()));
        // One row per punch: a date-time column, or a date column with a time column.
        if let Some(at) = DATETIME.iter().filter_map(|s| head.iter().position(|h| h == s)).find(|c| ok(*c, |v| date_time(v).is_some())) {
            let dir = find(&head, DIRECTION).filter(|c| ok(*c, |v| direction(v).is_some()));
            return Some((n, Layout::Log { code, at: Either::One(at), dir, branch }));
        }
        // The date on a "Date:" line above, each row only a time ("Log Date" = "09:39:37").
        if date_col.is_none() && rows[..n].iter().any(|x| date_line(x).is_some()) {
            if let Some(t) = TIME.iter().chain(DATE).chain(DATETIME).filter_map(|s| head.iter().position(|h| h == s)).find(|c| *c != code && ok(*c, |v| time(v, true).is_some())) {
                let dir = find(&head, DIRECTION).filter(|c| ok(*c, |v| direction(v).is_some()));
                return Some((n, Layout::Log { code, at: Either::Above(t), dir, branch }));
            }
        }
        let Some(date_col) = date_col else { continue };
        let pairs = in_out_cols(&head);
        if pairs.iter().any(|(i, o)| i.is_some() || o.is_some()) {
            return Some((n, Layout::InOut { code: Some(code), date: date_col, pairs, branch }));
        }
        if let Some(p) = find(&head, PUNCHES) {
            return Some((n, Layout::DayList { code, date: date_col, punches: p, branch }));
        }
        if let Some(t) = TIME.iter().filter_map(|s| head.iter().position(|h| h == s)).find(|c| *c != date_col && ok(*c, |v| time(v, true).is_some())) {
            let dir = find(&head, DIRECTION).filter(|c| ok(*c, |v| direction(v).is_some()));
            return Some((n, Layout::Log { code, at: Either::Split(date_col, t), dir, branch }));
        }
        // A date column whose cells hold the time as well ("Date" = "08/12/2026 09:05").
        if ok(date_col, |v| date_time(v).is_some()) {
            let dir = find(&head, DIRECTION).filter(|c| ok(*c, |v| direction(v).is_some()));
            return Some((n, Layout::Log { code, at: Either::One(date_col), dir, branch }));
        }
    }
    None
}

fn read(rows: &[Vec<String>], head: usize, l: &Layout) -> Vec<Punch> {
    let mut out = Vec::new();
    // In a file of employee blocks, the code of the block being read (the first block's line is above the header).
    let mut current = rows[..head].iter().rev().find_map(|r| block_code(r)).unwrap_or_default();
    // In a log by date, the date of the block being read.
    let mut day = rows[..head].iter().rev().find_map(|r| date_line(r));
    for r in rows.iter().skip(head + 1) {
        if let Some(c) = block_code(r) {
            current = c;
            continue;
        }
        if let Some(d) = date_line(r) {
            day = Some(d);
            continue;
        }
        let cell = |c: usize| r.get(c).map(|s| s.trim()).unwrap_or("");
        let code = |c: usize| {
            let v = cell(c);
            // An Excel number cell read as "1001.0" is code 1001.
            v.strip_suffix(".0").unwrap_or(v).to_string()
        };
        let branch = |b: Option<usize>| b.map(cell).filter(|v| !v.is_empty()).map(str::to_string);
        match l {
            Layout::Log { code: c, at, dir, branch: b } => {
                let at = match at {
                    Either::One(x) => date_time(cell(*x)),
                    Either::Split(d, t) => date(cell(*d)).zip(time(cell(*t), true)).map(|(d, t)| d.and_time(t)),
                    Either::Above(t) => day.zip(time(cell(*t), true)).map(|(d, t)| d.and_time(t)),
                };
                let (code, Some(at)) = (code(*c), at) else { continue };
                if code.is_empty() {
                    continue;
                }
                out.push(Punch { code, at, dir: dir.and_then(|d| direction(cell(d))), branch: branch(*b) });
            }
            Layout::InOut { code: c, date: d, pairs, branch: b } => {
                let (code, Some(day)) = (c.map(code).unwrap_or_else(|| current.clone()), date(cell(*d)).or_else(|| date_time(cell(*d)).map(|x| x.date()))) else { continue };
                if code.is_empty() {
                    continue;
                }
                // Times run forward through the day: a time earlier than the one before it is past midnight.
                let mut last: Option<NaiveDateTime> = None;
                for (i, o) in pairs {
                    for (col, dir) in [(i, "in"), (o, "out")] {
                        let Some(t) = col.and_then(|x| time(cell(x), true).or_else(|| date_time(cell(x)).map(|v| v.time()))) else { continue };
                        let mut at = day.and_time(t);
                        if last.is_some_and(|l| at < l) {
                            at += Duration::days(1);
                        }
                        last = Some(at);
                        out.push(Punch { code: code.clone(), at, dir: Some(dir), branch: branch(*b) });
                    }
                }
            }
            Layout::DayList { code: c, date: d, punches: p, branch: b } => {
                let (code, Some(day)) = (code(*c), date(cell(*d))) else { continue };
                if code.is_empty() {
                    continue;
                }
                for t in times_in(cell(*p)) {
                    out.push(Punch { code: code.clone(), at: day.and_time(t), dir: None, branch: branch(*b) });
                }
            }
            Layout::Grid { code: c, days, branch: b } => {
                let code = code(*c);
                if code.is_empty() || CODE.contains(&squash(&code).as_str()) {
                    continue; // blank or a repeated header row
                }
                for (col, day) in days {
                    for t in times_in(cell(*col)) {
                        out.push(Punch { code: code.clone(), at: day.and_time(t), dir: None, branch: branch(*b) });
                    }
                }
            }
        }
    }
    out
}

/// The branch short code a branch / outlet / location cell stands for, from (short_code, name) pairs.
fn branch_for(v: &str, branches: &[(String, String)]) -> Option<String> {
    let o = squash(v);
    (!o.is_empty()).then(|| branches.iter().find(|(code, name)| squash(code) == o || squash(name) == o).map(|(c, _)| c.clone())).flatten()
}

const LABELS: [(&str, &str); 8] = [
    ("log_by_date", "Log records report (date wise)"),
    ("essl_daily", "eSSL daily attendance report"),
    ("petpooja_shift_wise", "Petpooja shift wise attendance"),
    ("punch_log", "Punch log (one row per punch)"),
    ("daily_in_out", "Daily in / out report"),
    ("daily_punches", "Daily punches report"),
    ("monthly_grid", "Monthly attendance grid"),
    ("device_report", "Oneway Total Punches Report"),
];

pub(crate) fn label(format: &str) -> &'static str {
    LABELS.iter().find(|(k, _)| *k == format).map(|(_, l)| *l).unwrap_or("Punch import template")
}

/// Recognises the file. `Ok(None)`: it is the app's own template, imported as it is. `offset` is the local UTC
/// offset the times are in ("+05:30"); `branches` the organisation's (short_code, name) pairs.
#[cfg(test)]
pub(crate) fn detect(rows: &[Vec<String>], offset: &str, branches: &[(String, String)]) -> Result<Option<Detected>, AppError> {
    detect_book(&[rows.to_vec()], offset, branches)
}

/// `detect` over every sheet of a workbook. The template and the device report are recognised on the first sheet;
/// other layouts on each sheet, and the punches of every sheet that has one are imported together.
pub(crate) fn detect_book(sheets: &[Vec<Vec<String>>], offset: &str, branches: &[(String, String)]) -> Result<Option<Detected>, AppError> {
    let rows: &[Vec<String>] = sheets.first().map(|s| &s[..]).unwrap_or(&[]);
    let first: Vec<String> = rows.first().map(|r| r.iter().map(|c| c.trim().trim_end_matches('*').trim().to_lowercase().replace(' ', "_")).collect()).unwrap_or_default();
    if first.iter().any(|h| h == "external_id") && first.iter().any(|h| h == "punch_time") && first.iter().all(|h| h.is_empty() || TEMPLATE.contains(&h.as_str())) {
        return Ok(None);
    }
    if device_report::is_device_report(rows) {
        let c = device_report::to_punch_csv(rows, offset, branches)?;
        let source = json!({ "format": "device_report", "label": label("device_report"), "punches": c.punches, "employees": c.employees, "from": c.from, "to": c.to, "unmatched_branches": c.unmatched });
        return Ok(Some(Detected { csv: c.csv, source }));
    }
    let found: Vec<(&Vec<Vec<String>>, usize, Layout)> = sheets.iter().filter_map(|s| layout(s).map(|(h, l)| (s, h, l))).collect();
    let Some((rows, head, l)) = found.first() else {
        return Err(AppError::unprocessable(
            "unknown_format",
            "File layout not recognised",
            "Expected a punch log (employee code with punch date and time), a daily in/out report (code, date, in and out times), \
             a daily punches report (code, date and the day's punches in one cell), a monthly grid (code with one column per day), \
             the device's Total Punches Report, or the punch import template. Check that the header row names the employee code column.",
        ));
    };
    let (rows, head) = (&rows[..], *head);
    let named = |h: &str| rows[head].iter().any(|c| squash(c) == h);
    let format = match l {
        Layout::Log { at: Either::Above(_), .. } => "log_by_date",
        Layout::Log { .. } => "punch_log",
        Layout::InOut { code: None, .. } => "essl_daily",
        Layout::InOut { .. } if named("firstpunch") && named("lastpunch") && named("shift") => "petpooja_shift_wise",
        Layout::InOut { .. } => "daily_in_out",
        Layout::DayList { .. } => "daily_punches",
        Layout::Grid { .. } => "monthly_grid",
    };
    let punches: Vec<Punch> = found.iter().flat_map(|(s, h, l)| read(s, *h, l)).collect();
    // One punch per employee and minute; the first branch / direction read keeps it.
    let mut by: BTreeMap<(String, NaiveDateTime), (Option<&'static str>, Option<String>)> = BTreeMap::new();
    for p in punches {
        let at = p.at.with_second(0).unwrap_or(p.at);
        by.entry((p.code, at)).or_insert((p.dir, p.branch));
    }
    if by.is_empty() {
        return Err(AppError::unprocessable("wrong_template", "No punches found", format!("Read as a {} but no row had an employee code with a readable date and time", label(format).to_lowercase())));
    }
    let mut w = csv::Writer::from_writer(Vec::new());
    w.write_record(["external_id", "punch_time", "employee_code", "direction", "branch"]).map_err(|_| AppError::internal())?;
    let (mut employees, mut unmatched, mut dates) = (BTreeSet::new(), BTreeSet::new(), BTreeSet::new());
    for ((code, at), (dir, branch)) in &by {
        let b = branch.as_deref().map(|v| branch_for(v, branches).unwrap_or_else(|| {
            unmatched.insert(v.to_string());
            String::new()
        }));
        let id = format!("DEV-{code}-{}", at.format("%Y%m%d-%H%M"));
        w.write_record([id, format!("{}{offset}", at.format("%Y-%m-%dT%H:%M:00")), code.clone(), dir.unwrap_or("").to_string(), b.unwrap_or_default()])
            .map_err(|_| AppError::internal())?;
        employees.insert(code.clone());
        dates.insert(at.date());
    }
    let csv = w.into_inner().map_err(|_| AppError::internal())?;
    let source = json!({
        "format": format, "label": label(format), "header_row": head + 1, "sheets": found.len(), "punches": by.len(), "employees": employees.len(),
        "from": dates.first(), "to": dates.last(), "unmatched_branches": unmatched,
    });
    Ok(Some(Detected { csv, source }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sheet(text: &str) -> Vec<Vec<String>> {
        text.lines().map(|l| l.split('\t').map(|c| c.trim().to_string()).collect()).collect()
    }
    fn lines(d: &Detected) -> Vec<String> {
        String::from_utf8(d.csv.clone()).unwrap().lines().skip(1).map(str::to_string).collect()
    }
    const BR: &[(String, String)] = &[];

    #[test]
    fn values() {
        assert_eq!(date("08/12/2026"), NaiveDate::from_ymd_opt(2026, 12, 8));
        assert_eq!(date("2026-12-08"), NaiveDate::from_ymd_opt(2026, 12, 8));
        assert_eq!(date("8-Dec-26"), NaiveDate::from_ymd_opt(2026, 12, 8));
        assert_eq!(date("Dec 8, 2026"), NaiveDate::from_ymd_opt(2026, 12, 8));
        assert_eq!(time("9:05 PM", false), NaiveTime::from_hms_opt(21, 5, 0));
        assert_eq!(time("12:10am", false), NaiveTime::from_hms_opt(0, 10, 0));
        assert_eq!(time("09:05:59", false), NaiveTime::from_hms_opt(9, 5, 0));
        assert_eq!(time("9.05", false), None);
        assert_eq!(date_time("08-12-2026 09:05:00").map(|d| d.to_string()), Some("2026-12-08 09:05:00".into()));
        assert_eq!(times_in("P 09:02\n13:10, 6:15 PM").len(), 3);
    }

    #[test]
    fn template_passes_through() {
        assert!(detect(&sheet("external_id\tpunch_time\temployee_code"), "+05:30", BR).unwrap().is_none());
    }

    #[test]
    fn punch_log() {
        let d = detect(&sheet("Attendance Logs\nEmp Code\tName\tLog Date Time\tIn/Out\n101\tA\t08/12/2026 09:05 AM\tIN\n101\tA\t08/12/2026 06:10 PM\tOUT\nTotal\t\t\t"), "+05:30", BR).unwrap().unwrap();
        assert_eq!(d.source["format"], "punch_log");
        assert_eq!(lines(&d), vec!["DEV-101-20261208-0905,2026-12-08T09:05:00+05:30,101,in,", "DEV-101-20261208-1810,2026-12-08T18:10:00+05:30,101,out,"]);
    }

    #[test]
    fn log_by_date_over_sheets() {
        let s1 = sheet("\tLog Records Report (Date Wise)\n\tCompany:\tDefault\n\tDate:\t\t2026-12-20\n\tLog Date\t\tEmployee Code\tEmployee Name\t\tDirection\tDeviceName\n\t09:39:37\t\t102\tA R\t\t\tNW\n\t21:52:26\t\t102\tA R\t\t\tNW\n\tDate:\t\t2026-12-21\n\t09:40:04\t\t103\tM J\t\t\tTD");
        let s2 = sheet("\tLog Records Report (Date Wise)\n\tDepartment\t\tACCOUNTS\n\tDate:\t\t2026-12-20\n\tLog Date\t\tEmployee Code\tEmployee Name\t\tDirection\tDeviceName\n\t09:47:16\t\t1\tP A\t\t\tTD");
        let d = detect_book(&[s1, s2], "+05:30", BR).unwrap().unwrap();
        assert_eq!(d.source["format"], "log_by_date");
        assert_eq!(d.source["sheets"], 2);
        assert_eq!(lines(&d), vec![
            "DEV-1-20261220-0947,2026-12-20T09:47:00+05:30,1,,",
            "DEV-102-20261220-0939,2026-12-20T09:39:00+05:30,102,,",
            "DEV-102-20261220-2152,2026-12-20T21:52:00+05:30,102,,",
            "DEV-103-20261221-0940,2026-12-21T09:40:00+05:30,103,,",
        ]);
    }

    #[test]
    fn split_date_and_time() {
        let d = detect(&sheet("User ID\tDate\tTime\n7\t2026-12-08\t09:05:10\n7\t2026-12-08\t18:00"), "+05:30", BR).unwrap().unwrap();
        assert_eq!(d.source["format"], "punch_log");
        assert_eq!(d.source["punches"], 2);
    }

    #[test]
    fn daily_in_out_night_shift() {
        let d = detect(&sheet("Employee Code\tAttendance Date\tIn Time\tOut Time\tStatus\nE1\t08-12-2026\t22:00\t06:05\tP\nE2\t08-12-2026\t\t\tA"), "+05:30", BR).unwrap().unwrap();
        assert_eq!(d.source["format"], "daily_in_out");
        assert_eq!(lines(&d), vec!["DEV-E1-20261208-2200,2026-12-08T22:00:00+05:30,E1,in,", "DEV-E1-20261209-0605,2026-12-09T06:05:00+05:30,E1,out,"]);
    }

    #[test]
    fn daily_in_out_numbered() {
        let d = detect(&sheet("Emp Code\tDate\tIn1\tOut1\tIn2\tOut2\nE1\t08/12/2026\t09:00\t13:00\t13:45\t18:00"), "+05:30", BR).unwrap().unwrap();
        assert_eq!(d.source["punches"], 4);
    }

    #[test]
    fn daily_punches() {
        let d = detect(&sheet("Date\tEmp ID\tPunch Records\n2026-12-08\t55\t09:01(in), 13:00(out), 13:40(in), 18:02(out)"), "+05:30", BR).unwrap().unwrap();
        assert_eq!(d.source["format"], "daily_punches");
        assert_eq!(d.source["punches"], 4);
    }

    #[test]
    fn monthly_grid_by_day_number() {
        let d = detect(
            &sheet("Monthly Report for December 2026\nEmp Code\tName\t1\t2\t3\t4\t5\t6\t7\nE1\tA\t09:00 18:00\tA\tWO\t09:10 | 18:05\t\t\t\nE2\tB\tP 08:55 17:30\t\t\t\t\t\t"),
            "+05:30",
            BR,
        )
        .unwrap()
        .unwrap();
        assert_eq!(d.source["format"], "monthly_grid");
        assert_eq!(d.source["from"], "2026-12-01");
        assert!(lines(&d).iter().any(|l| l.starts_with("DEV-E1-20261204-0910")));
    }

    #[test]
    fn essl_blocks() {
        let d = detect(
            &sheet("\tDaily Attendance Report\n\tNov 01 2026  To  Nov 25 2026\n\tEmployee Code:\t\t1\tEmployee Name :\t\t\tA\n\tDate\t\tInTime\tOutTime\t\tShift\tTotal Duration\tStatus\n\t01-Nov-2026\t\t09:55\t15:10\t\tGS\t5:15\tPresent\n\t04-Nov-2026\t\t\t\t\tGS\t00:00\tAbsent\n\tTotal Duration=5 Hrs 15\n\tEmployee Code:\t\t2\tEmployee Name :\t\t\tB\n\tDate\t\tInTime\tOutTime\t\tShift\n\t02-Nov-2026\t\t21:00\t06:30\t\tNS\t9:30\tPresent\n\t03-Nov-2026\t\t09:00\t\t\tGS\t\tAbsent (No OutPunch)"),
            "+05:30",
            BR,
        )
        .unwrap()
        .unwrap();
        assert_eq!(d.source["format"], "essl_daily");
        assert_eq!(
            lines(&d),
            vec![
                "DEV-1-20261101-0955,2026-11-01T09:55:00+05:30,1,in,",
                "DEV-1-20261101-1510,2026-11-01T15:10:00+05:30,1,out,",
                "DEV-2-20261102-2100,2026-11-02T21:00:00+05:30,2,in,",
                "DEV-2-20261103-0630,2026-11-03T06:30:00+05:30,2,out,",
                "DEV-2-20261103-0900,2026-11-03T09:00:00+05:30,2,in,",
            ]
        );
    }

    #[test]
    fn petpooja_shift_wise() {
        let d = detect(
            &sheet("Employee ID\tEmployee Name\tDepartment\tDesignation\tDate\tDay\tShift\tFrom\tTo\tBreak From\tBreak To\tFirst Punch\tLast Punch\tTotal Working Hours\tTotal Break Hours\n1052\tA\tX\tY\t02-12-2026\tWednesday\tDefault Shift\t09:00 AM\t10:00 PM\t-\t-\t12:50 PM\t10:34 PM\t9h 20m\t23m\n1039\tB\tX\tY\t02-12-2026\tWednesday\tDefault Shift\t09:00 AM\t10:00 PM\t-\t-\t-\t-\t-\t-"),
            "+05:30",
            BR,
        )
        .unwrap()
        .unwrap();
        assert_eq!(d.source["format"], "petpooja_shift_wise");
        assert_eq!(lines(&d), vec!["DEV-1052-20261202-1250,2026-12-02T12:50:00+05:30,1052,in,", "DEV-1052-20261202-2234,2026-12-02T22:34:00+05:30,1052,out,"]);
    }

    /// A real export, read from the path in PUNCH_SAMPLE (not kept in the repo): `PUNCH_SAMPLE=… cargo test -p api
    /// --lib real_sample -- --ignored --nocapture` prints what it was read as.
    #[test]
    #[ignore]
    fn real_sample() {
        let path = std::env::var("PUNCH_SAMPLE").expect("PUNCH_SAMPLE");
        let book = crate::imports::read_book(&std::fs::read(path).unwrap()).unwrap();
        let d = detect_book(&book, "+05:30", BR).unwrap().unwrap();

        println!("{}", d.source);
        let ls = lines(&d);
        println!("first: {:?}\nlast: {:?}", &ls[..3.min(ls.len())], ls.last());
    }

    #[test]
    fn unknown_layout_is_refused() {
        assert!(detect(&sheet("foo\tbar\n1\t2"), "+05:30", BR).is_err());
    }
}
