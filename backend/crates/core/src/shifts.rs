//! Shift definitions (SH-01–07, SH-11, DEC-22, DEC-23, ATT-05) and roster rotation (AC-AT-02.5).
//! The database repeats the simple checks; the cross-field ones (core inside band, break inside shift) live here.

use chrono::{Datelike, Days, NaiveDate, NaiveTime};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShiftKind {
    Fixed,
    Flexible,
    FlexibleCore,
    Split,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NightDateRule {
    StartDate,
    EndDate,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BreakKind {
    Fixed,
    Window,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum HalfDayPoint {
    Middle,
    FixedTime,
    BreakStart,
}

/// The break inside one half-day session.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SessionBreak {
    None,
    /// Taken in a set window (`break_start`–`break_end`).
    Fixed,
    /// Up to `break_minutes`, any time in the session.
    Flexible,
}

/// One half of the day for half-day leave: its own hours and break.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct HalfSession {
    pub start: NaiveTime,
    pub end: NaiveTime,
    pub break_kind: SessionBreak,
    #[serde(default)]
    pub break_minutes: u32,
    #[serde(default)]
    pub break_start: Option<NaiveTime>,
    #[serde(default)]
    pub break_end: Option<NaiveTime>,
}

impl HalfSession {
    /// Minutes to work in this session: its length less its break.
    pub fn required_minutes(&self) -> i64 {
        after(self.start, self.end) - self.break_minutes as i64
    }
}

/// A fixed or flexible shift's own full-day break, set like a half-day session's break. When set it replaces
/// the shift's named breaks and the policy set's break.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DayBreak {
    pub break_kind: SessionBreak,
    #[serde(default)]
    pub break_minutes: u32,
    #[serde(default)]
    pub break_start: Option<NaiveTime>,
    #[serde(default)]
    pub break_end: Option<NaiveTime>,
}

/// A session or day break fits `start`–`end`: none has no minutes; flexible is shorter than the span, and its
/// optional window (when it may be taken) lies inside it and is at least as long as the break; fixed lies inside
/// it and its minutes are its window's length.
fn break_fits(kind: SessionBreak, minutes: u32, bs: Option<NaiveTime>, be: Option<NaiveTime>, start: NaiveTime, end: NaiveTime) -> bool {
    let span = after(start, end);
    match (kind, bs, be) {
        (SessionBreak::None, None, None) => minutes == 0,
        (SessionBreak::Flexible, None, None) => minutes > 0 && (minutes as i64) < span,
        (SessionBreak::Flexible, Some(bs), Some(be)) => {
            let (o1, o2) = (after(start, bs), after(start, be));
            minutes > 0 && (minutes as i64) < span && 0 <= o1 && o1 < o2 && o2 <= span && o2 - o1 >= minutes as i64
        }
        (SessionBreak::Fixed, Some(bs), Some(be)) => {
            let (o1, o2) = (after(start, bs), after(start, be));
            0 <= o1 && o1 < o2 && o2 <= span && o2 - o1 == minutes as i64 && (minutes as i64) < span
        }
        _ => false,
    }
}

/// The dated part of a shift (one shift version). Defaults are AC-AT-01.2.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct ShiftTimes {
    pub kind: ShiftKind,
    pub start_time: NaiveTime,
    pub end_time: NaiveTime,
    pub is_night: bool,
    pub night_date_rule: NightDateRule,
    pub required_minutes: i32,
    pub window_before_min: i32,
    pub window_after_min: i32,
    pub flex_earliest: Option<NaiveTime>,
    pub flex_latest: Option<NaiveTime>,
    pub core_start: Option<NaiveTime>,
    pub core_end: Option<NaiveTime>,
    pub break_kind: Option<BreakKind>,
    pub break_start: Option<NaiveTime>,
    pub break_end: Option<NaiveTime>,
    pub half_day_point: HalfDayPoint,
    pub half_day_time: Option<NaiveTime>,
    /// [session 1, session 2] for half days; when set they replace `half_day_point`.
    pub half_sessions: Option<[HalfSession; 2]>,
    /// The shift's own full-day break (fixed and flexible shifts); None = named breaks or the policy set's break.
    pub day_break: Option<DayBreak>,
    /// Named breaks (BK-09); the API sets these from `break_ids`, never from the body.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub breaks: Vec<NamedBreak>,
}

/// A break template attached to a shift version (BK-09). Its rule never changes once saved.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct NamedBreak {
    pub id: Uuid,
    pub code: String,
    pub name: String,
    pub paid: bool,
    pub minutes: i32,
    pub window_start: Option<NaiveTime>,
    pub window_end: Option<NaiveTime>,
}

fn t(h: u32, m: u32) -> NaiveTime {
    NaiveTime::from_hms_opt(h, m, 0).expect("valid time")
}

impl Default for ShiftTimes {
    fn default() -> Self {
        Self {
            kind: ShiftKind::Fixed,
            start_time: t(9, 0),
            end_time: t(18, 0),
            is_night: false,
            night_date_rule: NightDateRule::StartDate,
            required_minutes: 480,
            window_before_min: 180,
            window_after_min: 360,
            flex_earliest: None,
            flex_latest: None,
            core_start: None,
            core_end: None,
            break_kind: None,
            break_start: None,
            break_end: None,
            half_day_point: HalfDayPoint::Middle,
            half_day_time: None,
            half_sessions: None,
            day_break: None,
            breaks: Vec::new(),
        }
    }
}

/// (field, code, message) for each rule broken.
pub type ShiftErrors = Vec<(&'static str, &'static str, String)>;

/// Minutes from `start` to `x`, going forward past midnight when needed.
fn after(start: NaiveTime, x: NaiveTime) -> i64 {
    (x - start).num_minutes().rem_euclid(24 * 60)
}

impl ShiftTimes {
    pub fn check(&self) -> ShiftErrors {
        let mut e = ShiftErrors::new();
        let flexible = matches!(self.kind, ShiftKind::Flexible | ShiftKind::FlexibleCore);
        let crosses = self.end_time <= self.start_time;
        if !flexible && crosses && !self.is_night {
            e.push(("is_night", "night_flag_required", "This shift ends at or before it starts; mark it as a night shift".into()));
        }
        if !flexible && !crosses && self.is_night {
            e.push(("is_night", "invalid_value", "Only a shift that crosses midnight is a night shift".into()));
        }
        if !(1..=1440).contains(&self.required_minutes) {
            e.push(("required_minutes", "invalid_value", "Required minutes must be 1 to 1440".into()));
        }
        for (f, v) in [("window_before_min", self.window_before_min), ("window_after_min", self.window_after_min)] {
            if !(0..=720).contains(&v) {
                e.push((f, "invalid_value", "Window must be 0 to 720 minutes".into()));
            }
        }
        match (flexible, self.flex_earliest, self.flex_latest) {
            (true, Some(a), Some(b)) => {
                if a == b {
                    e.push(("flex_latest", "invalid_value", "The flexible band needs a start and an end".into()));
                }
                if self.kind == ShiftKind::FlexibleCore {
                    match (self.core_start, self.core_end) {
                        (Some(cs), Some(ce)) => {
                            let band = after(a, b);
                            if !(after(a, cs) < after(a, ce) && after(a, ce) <= band) {
                                e.push(("core_start", "core_outside_band", "Core hours must fall inside the flexible band".into()));
                            }
                        }
                        _ => e.push(("core_start", "required", "Core start and end are required".into())),
                    }
                }
            }
            (true, _, _) => e.push(("flex_earliest", "required", "Earliest check-in and latest check-out are required".into())),
            (false, a, b) if a.is_some() || b.is_some() => e.push(("flex_earliest", "invalid_value", "Only flexible shifts have a band".into())),
            _ => {}
        }
        if self.kind != ShiftKind::FlexibleCore && (self.core_start.is_some() || self.core_end.is_some()) {
            e.push(("core_start", "invalid_value", "Only flexible shifts with core hours have core times".into()));
        }
        if self.kind == ShiftKind::Split {
            match (self.break_kind, self.break_start, self.break_end) {
                (Some(_), Some(bs), Some(be)) => {
                    let len = after(self.start_time, self.end_time);
                    if !(0 < after(self.start_time, bs) && after(self.start_time, bs) < after(self.start_time, be) && after(self.start_time, be) < len) {
                        e.push(("break_start", "invalid_value", "The break must fall inside the shift".into()));
                    }
                }
                _ => e.push(("break_kind", "required", "A split shift needs its break type, start and end".into())),
            }
        } else if self.break_kind.is_some() || self.break_start.is_some() || self.break_end.is_some() {
            e.push(("break_kind", "invalid_value", "Only split shifts have a break here; other breaks are set in the policy set".into()));
        }
        if self.kind == ShiftKind::Split && !self.breaks.is_empty() {
            e.push(("break_ids", "invalid_value", "A split shift's gap is its break; named breaks are for other shifts".into()));
        }
        if let Some(x) = &self.day_break {
            if self.kind == ShiftKind::Split {
                e.push(("day_break", "invalid_value", "A split shift's gap is its break".into()));
            } else if !self.breaks.is_empty() {
                e.push(("day_break", "invalid_value", "Choose either the shift's own break or break templates, not both".into()));
            } else if !break_fits(x.break_kind, x.break_minutes, x.break_start, x.break_end, self.start_time, self.end_time) {
                e.push(("day_break", "invalid_value", "No break: no minutes. Flexible: minutes shorter than the shift. Fixed: a start and end inside the shift".into()));
            }
        }
        if (self.half_day_point == HalfDayPoint::FixedTime) != self.half_day_time.is_some() {
            e.push(("half_day_time", "invalid_value", "Give a half-day time only with the fixed-time split point".into()));
        }
        if self.half_day_point == HalfDayPoint::BreakStart && self.kind != ShiftKind::Split {
            e.push(("half_day_point", "invalid_value", "Break start is only for split shifts".into()));
        }
        if let Some(hs) = &self.half_sessions {
            if self.kind != ShiftKind::Fixed {
                e.push(("half_sessions", "invalid_value", "Half-day sessions are for fixed shifts; a split shift's halves are its two parts".into()));
            }
            let len = after(self.start_time, self.end_time);
            let at = |x: NaiveTime| if x == self.end_time { len } else { after(self.start_time, x) };
            let [a, b] = hs;
            if !(at(a.start) < at(a.end) && at(a.end) <= at(b.start) && at(b.start) < at(b.end) && at(b.end) <= len) {
                e.push(("half_sessions", "invalid_value", "The first half must end before the second half starts, both inside the shift".into()));
            }
            for (i, x) in hs.iter().enumerate() {
                let f = if i == 0 { "half_sessions[0]" } else { "half_sessions[1]" };
                if !break_fits(x.break_kind, x.break_minutes, x.break_start, x.break_end, x.start, x.end) {
                    e.push((f, "invalid_value", "No break: no minutes. Flexible: minutes shorter than the session. Fixed: a start and end inside the session".into()));
                }
            }
        }
        e
    }
}

/// One slot of a rotation pattern: a shift, or a weekly off.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Slot {
    Shift(Uuid),
    WeeklyOff,
}

/// Roster entries for `weeks` weeks from `start`: week i uses `pattern[i % len]`; days whose ISO weekday
/// (1 = Monday) is in `offs` are weekly offs. An empty pattern gives no entries.
pub fn rotation(start: NaiveDate, weeks: u32, pattern: &[Slot], offs: &[u32]) -> Vec<(NaiveDate, Slot)> {
    if pattern.is_empty() {
        return Vec::new();
    }
    (0..weeks * 7)
        .filter_map(|i| {
            let d = start.checked_add_days(Days::new(i as u64))?;
            let slot = if offs.contains(&d.weekday().number_from_monday()) { Slot::WeeklyOff } else { pattern[(i / 7) as usize % pattern.len()] };
            Some((d, slot))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn codes(s: &ShiftTimes) -> Vec<&'static str> {
        s.check().iter().map(|e| e.1).collect()
    }

    #[test]
    fn default_shift_is_valid_and_times_parse_without_seconds() {
        assert!(ShiftTimes::default().check().is_empty());
        let s: ShiftTimes = serde_json::from_value(serde_json::json!({ "start_time": "06:00", "end_time": "14:00" })).unwrap();
        assert_eq!((s.start_time, s.end_time, s.required_minutes), (t(6, 0), t(14, 0), 480));
    }

    #[test]
    fn crossing_midnight_needs_the_night_flag_and_only_then() {
        let mut s = ShiftTimes { start_time: t(22, 0), end_time: t(6, 0), ..Default::default() };
        assert_eq!(codes(&s), ["night_flag_required"]);
        s.is_night = true;
        assert!(s.check().is_empty());
        let day = ShiftTimes { is_night: true, ..Default::default() };
        assert_eq!(codes(&day), ["invalid_value"]);
    }

    #[test]
    fn core_hours_must_sit_inside_the_band() {
        let band = ShiftTimes { kind: ShiftKind::FlexibleCore, flex_earliest: Some(t(8, 0)), flex_latest: Some(t(20, 0)), ..Default::default() };
        assert_eq!(codes(&band), ["required"]);
        let ok = ShiftTimes { core_start: Some(t(11, 0)), core_end: Some(t(16, 0)), ..band.clone() };
        assert!(ok.check().is_empty());
        let out = ShiftTimes { core_start: Some(t(7, 0)), core_end: Some(t(16, 0)), ..band };
        assert_eq!(codes(&out), ["core_outside_band"]);
    }

    #[test]
    fn split_break_inside_the_shift_even_overnight() {
        let split = ShiftTimes { kind: ShiftKind::Split, break_kind: Some(BreakKind::Fixed), break_start: Some(t(13, 0)), break_end: Some(t(15, 0)), ..Default::default() };
        assert!(split.check().is_empty());
        let outside = ShiftTimes { break_end: Some(t(19, 0)), ..split.clone() };
        assert_eq!(codes(&outside), ["invalid_value"]);
        let night = ShiftTimes { start_time: t(20, 0), end_time: t(4, 0), is_night: true, break_start: Some(t(23, 30)), break_end: Some(t(0, 30)), ..split };
        assert!(night.check().is_empty());
        let fixed_with_break = ShiftTimes { break_kind: Some(BreakKind::Fixed), ..Default::default() };
        assert_eq!(codes(&fixed_with_break), ["invalid_value"]);
    }

    #[test]
    fn half_sessions_sit_in_order_inside_the_shift() {
        let ses = |a: (u32, u32), b: (u32, u32), k: SessionBreak, m: u32, w: Option<((u32, u32), (u32, u32))>| HalfSession {
            start: t(a.0, a.1), end: t(b.0, b.1), break_kind: k, break_minutes: m,
            break_start: w.map(|w| t(w.0 .0, w.0 .1)), break_end: w.map(|w| t(w.1 .0, w.1 .1)),
        };
        let base = ShiftTimes { start_time: t(10, 0), end_time: t(22, 0), required_minutes: 660, ..Default::default() };
        let ok = ShiftTimes { half_sessions: Some([ses((10, 0), (16, 0), SessionBreak::Fixed, 30, Some(((13, 0), (13, 30)))), ses((16, 0), (22, 0), SessionBreak::Flexible, 30, None)]), ..base.clone() };
        assert!(ok.check().is_empty());
        assert_eq!(ok.half_sessions.unwrap()[0].required_minutes(), 330);
        // Uneven, no break in the first: 10–15 and 15–22.
        // A flexible break may carry a window: inside the session and no shorter than the break.
        let windowed = ShiftTimes { half_sessions: Some([ses((10, 0), (16, 0), SessionBreak::Flexible, 30, Some(((12, 0), (14, 0)))), ses((16, 0), (22, 0), SessionBreak::None, 0, None)]), ..base.clone() };
        assert!(windowed.check().is_empty(), "{:?}", windowed.check());
        let tight = ShiftTimes { half_sessions: Some([ses((10, 0), (16, 0), SessionBreak::Flexible, 30, Some(((12, 0), (12, 15)))), ses((16, 0), (22, 0), SessionBreak::None, 0, None)]), ..base.clone() };
        assert!(!tight.check().is_empty());
        let uneven = ShiftTimes { half_sessions: Some([ses((10, 0), (15, 0), SessionBreak::None, 0, None), ses((15, 0), (22, 0), SessionBreak::Flexible, 60, None)]), ..base.clone() };
        assert!(uneven.check().is_empty());
        let overlap = ShiftTimes { half_sessions: Some([ses((10, 0), (17, 0), SessionBreak::None, 0, None), ses((16, 0), (22, 0), SessionBreak::None, 0, None)]), ..base.clone() };
        assert_eq!(codes(&overlap), ["invalid_value"]);
        let bad_break = ShiftTimes { half_sessions: Some([ses((10, 0), (16, 0), SessionBreak::Fixed, 45, Some(((13, 0), (13, 30)))), ses((16, 0), (22, 0), SessionBreak::None, 0, None)]), ..base.clone() };
        assert_eq!(codes(&bad_break), ["invalid_value"]);
        // Overnight: 22:00–07:00 split at 02:30.
        let night = ShiftTimes { start_time: t(22, 0), end_time: t(7, 0), is_night: true, half_sessions: Some([ses((22, 0), (2, 30), SessionBreak::Flexible, 30, None), ses((2, 30), (7, 0), SessionBreak::None, 0, None)]), ..Default::default() };
        assert!(night.check().is_empty());
        let s: ShiftTimes = serde_json::from_value(serde_json::json!({ "start_time": "10:00", "end_time": "22:00",
            "half_sessions": [{ "start": "10:00", "end": "16:00", "break_kind": "none" }, { "start": "16:00", "end": "22:00", "break_kind": "flexible", "break_minutes": 30 }] })).unwrap();
        assert!(s.check().is_empty());
    }

    #[test]
    fn rotation_cycles_weekly_and_keeps_weekly_offs() {
        let (m, e) = (Uuid::from_u128(1), Uuid::from_u128(2));
        let start = NaiveDate::from_ymd_opt(2026, 11, 2).unwrap(); // a Monday
        let r = rotation(start, 3, &[Slot::Shift(m), Slot::Shift(e)], &[7]);
        assert_eq!(r.len(), 21);
        assert_eq!(r[0], (start, Slot::Shift(m)));
        assert_eq!(r[6].1, Slot::WeeklyOff); // Sunday
        assert_eq!(r[7].1, Slot::Shift(e)); // week 2
        assert_eq!(r[14].1, Slot::Shift(m)); // back to the first
        assert!(rotation(start, 2, &[], &[]).is_empty());
    }
}
