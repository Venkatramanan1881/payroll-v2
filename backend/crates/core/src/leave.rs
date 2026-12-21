//! Leave rules (BRD 9.8, C08): which days a request takes and how many count, the sandwich rule (LM-16–20),
//! credits (LM-02–05), year end (LM-06). Pure: the API reads the calendar and balances and passes them in.

use crate::policy::{SandwichCountsAs, SandwichSides};
use chrono::{Datelike, Duration, NaiveDate};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Portion {
    Full,
    FirstHalf,
    SecondHalf,
}

impl Portion {
    pub fn as_str(self) -> &'static str {
        match self {
            Portion::Full => "full",
            Portion::FirstHalf => "first_half",
            Portion::SecondHalf => "second_half",
        }
    }
    pub fn parse(s: &str) -> Option<Self> {
        match s {
            "full" => Some(Portion::Full),
            "first_half" => Some(Portion::FirstHalf),
            "second_half" => Some(Portion::SecondHalf),
            _ => None,
        }
    }
    fn fraction(self) -> f64 {
        if self == Portion::Full {
            1.0
        } else {
            0.5
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DayKind {
    /// A working day on leave.
    Leave,
    /// A weekly off or holiday inside the leave: not counted.
    Off,
    /// An off day counted by the sandwich rule.
    Sandwich,
}

impl DayKind {
    pub fn as_str(self) -> &'static str {
        match self {
            DayKind::Leave => "leave",
            DayKind::Off => "off",
            DayKind::Sandwich => "sandwich",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PlanDay {
    pub date: NaiveDate,
    pub portion: Portion,
    pub kind: DayKind,
    /// Part of the day taken: 0, 0.5 or 1.
    pub counted: f64,
    /// Paid from the balance (false = loss of pay: an unpaid type, or a sandwich day counted as unpaid).
    pub paid: bool,
}

/// The day next to an off-day run just outside the request (LM-17).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Neighbour {
    Leave,
    Absent,
    /// Worked, not known yet, or another off day beyond the lookup.
    Other,
}

/// What the sandwich rule needs (LM-16–20); `covered` = the leave type is one it applies to (LM-19).
#[derive(Debug, Clone, Copy)]
pub struct Sandwich {
    pub on: bool,
    pub covered: bool,
    pub sides: SandwichSides,
    pub one_side: bool,
    pub counts_as: SandwichCountsAs,
}

impl Sandwich {
    pub const OFF: Sandwich = Sandwich { on: false, covered: false, sides: SandwichSides::Either, one_side: false, counts_as: SandwichCountsAs::SameType };

    fn side_ok(&self, n: Neighbour) -> bool {
        match (self.sides, n) {
            (_, Neighbour::Other) => false,
            (SandwichSides::Either, _) => true,
            (SandwichSides::Leave, Neighbour::Leave) | (SandwichSides::Absence, Neighbour::Absent) => true,
            _ => false,
        }
    }
}

/// The days a request takes. `off` says whether a date is a weekly off or holiday for the employee.
/// `before` / `after`: off days just outside the request, nearest first, and the day beyond them.
pub fn plan(
    from: NaiveDate,
    to: NaiveDate,
    first_day: Portion,
    last_day: Portion,
    paid: bool,
    off: &dyn Fn(NaiveDate) -> bool,
    sw: Sandwich,
    before: (&[NaiveDate], Neighbour),
    after: (&[NaiveDate], Neighbour),
) -> Vec<PlanDay> {
    let mut days: Vec<PlanDay> = Vec::new();
    let mut d = from;
    while d <= to {
        let portion = if d == from && first_day != Portion::Full {
            first_day
        } else if d == to && from != to && last_day != Portion::Full {
            last_day
        } else {
            Portion::Full
        };
        let (kind, counted) = if off(d) { (DayKind::Off, 0.0) } else { (DayKind::Leave, portion.fraction()) };
        days.push(PlanDay { date: d, portion, kind, counted, paid });
        d += Duration::days(1);
    }
    if !(sw.on && sw.covered) {
        return days;
    }
    let sandwich_paid = paid && sw.counts_as == SandwichCountsAs::SameType;
    let full = |p: &PlanDay| p.kind == DayKind::Leave && p.portion == Portion::Full;
    // Inside the request: off runs between two full leave days (the request itself is the leave on both sides).
    if sw.side_ok(Neighbour::Leave) {
        let idx: Vec<usize> = days.iter().enumerate().filter(|(_, p)| full(p)).map(|(i, _)| i).collect();
        for w in idx.windows(2) {
            for p in &mut days[w[0] + 1..w[1]] {
                if p.kind == DayKind::Off {
                    (p.kind, p.counted, p.paid) = (DayKind::Sandwich, 1.0, sandwich_paid);
                }
            }
        }
    }
    // Outside: an off run touching the request whose far side is leave or absence (or any, LM-18).
    let edge_full = |p: Option<&PlanDay>| p.is_some_and(full);
    let applies = |n: Neighbour| sw.side_ok(n) || (sw.one_side && sw.side_ok(Neighbour::Leave));
    let mut add = Vec::new();
    if edge_full(days.first()) && !before.0.is_empty() && applies(before.1) {
        add.extend(before.0.iter().copied());
    }
    if edge_full(days.last()) && !after.0.is_empty() && applies(after.1) {
        add.extend(after.0.iter().copied());
    }
    for date in add {
        days.push(PlanDay { date, portion: Portion::Full, kind: DayKind::Sandwich, counted: 1.0, paid: sandwich_paid });
    }
    days.sort_by_key(|p| p.date);
    days
}

/// Days taken from the balance: the paid part of the plan.
pub fn debit(days: &[PlanDay]) -> f64 {
    days.iter().filter(|p| p.paid).map(|p| p.counted).sum()
}

/// Days of the request counted at all (paid or not), for the maximum per request (LM-10).
pub fn length(days: &[PlanDay]) -> f64 {
    days.iter().map(|p| p.counted).sum()
}

/// Rounded down to the nearest half day (credits never round up).
pub fn half_down(x: f64) -> f64 {
    ((x + 1e-9) * 2.0).floor() / 2.0
}

/// First day of the leave year holding `d`, for a year starting in `start_month` (OR-01).
pub fn leave_year(d: NaiveDate, start_month: u32) -> NaiveDate {
    let m = start_month.clamp(1, 12);
    let y = if d.month() >= m { d.year() } else { d.year() - 1 };
    NaiveDate::from_ymd_opt(y, m, 1).expect("valid month")
}

pub fn add_months(d: NaiveDate, n: i32) -> NaiveDate {
    let total = d.year() * 12 + d.month0() as i32 + n;
    NaiveDate::from_ymd_opt(total.div_euclid(12), total.rem_euclid(12) as u32 + 1, 1).expect("valid month")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CreditMethod {
    None,
    YearlyGrant,
    Monthly,
    Quarterly,
    DaysWorked,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JoinerRule {
    Prorated,
    Full,
    None,
}

/// The credit periods of a leave year: (start, end inclusive). A yearly grant has one; days worked is monthly.
pub fn periods(method: CreditMethod, year: NaiveDate) -> Vec<(NaiveDate, NaiveDate)> {
    let (n, step) = match method {
        CreditMethod::None => return Vec::new(),
        CreditMethod::YearlyGrant => (1, 12),
        CreditMethod::Monthly | CreditMethod::DaysWorked => (12, 1),
        CreditMethod::Quarterly => (4, 3),
    };
    (0..n).map(|i| (add_months(year, i * step), add_months(year, (i + 1) * step) - Duration::days(1))).collect()
}

/// LM-06b: the periods of a leave year whose leftover balance is encashed: weeks from the year's first day (the
/// last one ends with the year), months or quarters. Yearly (or anything else) has none: year end handles it.
pub fn encash_periods(frequency: &str, year: NaiveDate) -> Vec<(NaiveDate, NaiveDate)> {
    let end = add_months(year, 12) - Duration::days(1);
    match frequency {
        "weekly" => {
            let mut out = Vec::new();
            let mut s = year;
            while s <= end {
                out.push((s, (s + Duration::days(6)).min(end)));
                s += Duration::days(7);
            }
            out
        }
        "monthly" => periods(CreditMethod::Monthly, year),
        "quarterly" => periods(CreditMethod::Quarterly, year),
        _ => Vec::new(),
    }
}

/// A period's credit for someone employed from `joined` (LM-04): a full credit when employed the whole period;
/// a joiner gets it in full, pro-rated by the days employed, or none. Employment ending in the period pro-rates too.
pub fn period_credit(amount: f64, period: (NaiveDate, NaiveDate), joined: NaiveDate, left: Option<NaiveDate>, rule: JoinerRule) -> f64 {
    let (start, end) = period;
    if joined > end || left.is_some_and(|l| l < start) {
        return 0.0;
    }
    let from = joined.max(start);
    let to = left.map_or(end, |l| l.min(end));
    let all = (end - start).num_days() + 1;
    let worked = (to - from).num_days() + 1;
    if joined > start {
        return match rule {
            JoinerRule::Full => amount,
            JoinerRule::None => 0.0,
            JoinerRule::Prorated => half_down(amount * worked as f64 / all as f64),
        };
    }
    if worked < all {
        half_down(amount * worked as f64 / all as f64)
    } else {
        amount
    }
}

/// Earned by days worked (LM-02): `credit` days for every `per` days worked, over the year so far.
pub fn earned(worked: f64, per: u32, credit: f64) -> f64 {
    if per == 0 {
        return 0.0;
    }
    (worked / per as f64 + 1e-9).floor() * credit
}

/// A credit limited by the maximum balance (LM-05): never takes the balance above the cap, never negative.
pub fn capped(credit: f64, balance: f64, max: Option<f64>) -> f64 {
    match max {
        Some(m) => credit.min((m - balance).max(0.0)),
        None => credit,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum YearEndRule {
    Lapse,
    CarryForward,
    Encash,
    CarryThenEncash,
}

#[derive(Debug, Clone, Copy, PartialEq, Default, Serialize)]
pub struct YearEnd {
    pub carry: f64,
    pub encash: f64,
    pub lapse: f64,
}

/// What happens to a balance at the end of the leave year (LM-06). A negative balance is carried as it is.
/// A cap of None means no cap.
pub fn year_end(balance: f64, rule: YearEndRule, carry_max: Option<f64>, encash_max: Option<f64>) -> YearEnd {
    if balance < 0.0 {
        return YearEnd { carry: balance, ..Default::default() };
    }
    let cap = |m: Option<f64>, left: f64| m.map_or(left, |m| m.min(left));
    let (mut left, mut out) = (balance, YearEnd::default());
    if matches!(rule, YearEndRule::CarryForward | YearEndRule::CarryThenEncash) {
        out.carry = cap(carry_max, left);
        left -= out.carry;
    }
    if matches!(rule, YearEndRule::Encash | YearEndRule::CarryThenEncash) {
        out.encash = cap(encash_max, left);
        left -= out.encash;
    }
    out.lapse = left;
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encash_periods_cover_the_year() {
        let y = NaiveDate::from_ymd_opt(2026, 4, 1).unwrap();
        let w = encash_periods("weekly", y);
        assert_eq!((w.len(), w[0], w.last().unwrap().1), (53, (y, NaiveDate::from_ymd_opt(2026, 4, 7).unwrap()), NaiveDate::from_ymd_opt(2027, 3, 31).unwrap()));
        assert_eq!(encash_periods("monthly", y).len(), 12);
        assert_eq!(encash_periods("quarterly", y)[1], (NaiveDate::from_ymd_opt(2026, 7, 1).unwrap(), NaiveDate::from_ymd_opt(2026, 9, 30).unwrap()));
        assert!(encash_periods("yearly", y).is_empty());
    }

    fn d(m: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, m, day).unwrap()
    }
    /// Sundays off (2026-12-06, 13, 20 are Sundays).
    fn sunday(x: NaiveDate) -> bool {
        x.weekday() == chrono::Weekday::Sun
    }
    fn on(sides: SandwichSides, one_side: bool) -> Sandwich {
        Sandwich { on: true, covered: true, sides, one_side, counts_as: SandwichCountsAs::SameType }
    }

    #[test]
    fn off_days_inside_a_leave_are_not_counted_without_the_sandwich_rule() {
        let p = plan(d(12, 4), d(12, 8), Portion::Full, Portion::Full, true, &sunday, Sandwich::OFF, (&[], Neighbour::Other), (&[], Neighbour::Other));
        assert_eq!(p.len(), 5);
        assert_eq!(p[2].kind, DayKind::Off);
        assert_eq!(debit(&p), 4.0);
    }

    #[test]
    fn half_days_at_the_edges() {
        let p = plan(d(12, 7), d(12, 9), Portion::SecondHalf, Portion::FirstHalf, true, &sunday, Sandwich::OFF, (&[], Neighbour::Other), (&[], Neighbour::Other));
        assert_eq!(p.iter().map(|x| x.counted).collect::<Vec<_>>(), vec![0.5, 1.0, 0.5]);
        let one = plan(d(12, 7), d(12, 7), Portion::FirstHalf, Portion::Full, true, &sunday, Sandwich::OFF, (&[], Neighbour::Other), (&[], Neighbour::Other));
        assert_eq!((one[0].portion, debit(&one)), (Portion::FirstHalf, 0.5));
    }

    #[test]
    fn sandwich_inside_and_outside() {
        // Inside: Sat 5 – Mon 7 with Sunday between two full leave days.
        let p = plan(d(12, 5), d(12, 7), Portion::Full, Portion::Full, true, &sunday, on(SandwichSides::Either, false), (&[], Neighbour::Other), (&[], Neighbour::Other));
        assert_eq!((p[1].kind, debit(&p)), (DayKind::Sandwich, 3.0));
        // Absence only: the request's own leave on both sides doesn't count.
        let p = plan(d(12, 5), d(12, 7), Portion::Full, Portion::Full, true, &sunday, on(SandwichSides::Absence, false), (&[], Neighbour::Other), (&[], Neighbour::Other));
        assert_eq!(debit(&p), 2.0);
        // Outside: leave Monday 7 after an absent Saturday 5; Sunday 6 joins the request.
        let p = plan(d(12, 7), d(12, 7), Portion::Full, Portion::Full, true, &sunday, on(SandwichSides::Either, false), (&[d(12, 6)], Neighbour::Absent), (&[], Neighbour::Other));
        assert_eq!((p.len(), p[0].date, debit(&p)), (2, d(12, 6), 2.0));
        // Worked on the far side: no sandwich unless one side is enough (LM-18).
        let p = plan(d(12, 7), d(12, 7), Portion::Full, Portion::Full, true, &sunday, on(SandwichSides::Either, false), (&[d(12, 6)], Neighbour::Other), (&[], Neighbour::Other));
        assert_eq!(p.len(), 1);
        let p = plan(d(12, 7), d(12, 7), Portion::Full, Portion::Full, true, &sunday, on(SandwichSides::Either, true), (&[d(12, 6)], Neighbour::Other), (&[], Neighbour::Other));
        assert_eq!(p.len(), 2);
        // A half day at the edge doesn't pull the off day in; counted as unpaid keeps it off the balance.
        let p = plan(d(12, 7), d(12, 7), Portion::SecondHalf, Portion::Full, true, &sunday, on(SandwichSides::Either, true), (&[d(12, 6)], Neighbour::Leave), (&[], Neighbour::Other));
        assert_eq!(p.len(), 1);
        let mut sw = on(SandwichSides::Either, false);
        sw.counts_as = SandwichCountsAs::Unpaid;
        let p = plan(d(12, 5), d(12, 7), Portion::Full, Portion::Full, true, &sunday, sw, (&[], Neighbour::Other), (&[], Neighbour::Other));
        assert_eq!((debit(&p), length(&p), p[1].paid), (2.0, 3.0, false));
    }

    #[test]
    fn leave_years_and_periods() {
        assert_eq!(leave_year(d(3, 31), 4), NaiveDate::from_ymd_opt(2025, 4, 1).unwrap());
        assert_eq!(leave_year(d(4, 1), 4), d(4, 1));
        assert_eq!(leave_year(d(12, 10), 1), d(1, 1));
        let q = periods(CreditMethod::Quarterly, d(4, 1));
        assert_eq!(q[3], (NaiveDate::from_ymd_opt(2027, 1, 1).unwrap(), NaiveDate::from_ymd_opt(2027, 3, 31).unwrap()));
        assert_eq!(periods(CreditMethod::Monthly, d(1, 1))[1], (d(2, 1), d(2, 28)));
        assert!(periods(CreditMethod::None, d(1, 1)).is_empty());
    }

    #[test]
    fn credits_for_joiners_and_leavers() {
        let nov = (d(11, 1), d(11, 30));
        assert_eq!(period_credit(1.5, nov, d(1, 1), None, JoinerRule::Prorated), 1.5);
        assert_eq!(period_credit(1.5, nov, d(11, 16), None, JoinerRule::Prorated), 0.5); // 15/30 × 1.5 = 0.75 → 0.5
        assert_eq!(period_credit(1.5, nov, d(11, 16), None, JoinerRule::Full), 1.5);
        assert_eq!(period_credit(1.5, nov, d(11, 16), None, JoinerRule::None), 0.0);
        assert_eq!(period_credit(1.0, nov, d(12, 1), None, JoinerRule::Full), 0.0);
        assert_eq!(period_credit(12.0, (d(1, 1), d(12, 31)), d(1, 1), Some(d(6, 30)), JoinerRule::Full), 5.5);
        assert_eq!(earned(41.5, 20, 1.0), 2.0);
        assert_eq!(capped(2.0, 29.0, Some(30.0)), 1.0);
        assert_eq!(capped(2.0, 31.0, Some(30.0)), 0.0);
    }

    #[test]
    fn year_end_rules() {
        assert_eq!(year_end(10.0, YearEndRule::Lapse, None, None), YearEnd { carry: 0.0, encash: 0.0, lapse: 10.0 });
        assert_eq!(year_end(10.0, YearEndRule::CarryForward, Some(6.0), None), YearEnd { carry: 6.0, encash: 0.0, lapse: 4.0 });
        assert_eq!(year_end(10.0, YearEndRule::CarryThenEncash, Some(6.0), Some(3.0)), YearEnd { carry: 6.0, encash: 3.0, lapse: 1.0 });
        assert_eq!(year_end(10.0, YearEndRule::Encash, None, None), YearEnd { carry: 0.0, encash: 10.0, lapse: 0.0 });
        assert_eq!(year_end(-2.0, YearEndRule::Lapse, None, None).carry, -2.0);
    }
}
