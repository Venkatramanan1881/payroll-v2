# State Machines — Package 2: Attendance

Phase 2 artefact (SKILL.md §4). Revision 1 · 24 November 2026 · Status: **Approved at Gate 2 on 24 November 2026.**
Revision 2 · 21 December 2026: SM-AT-8 changed (no daily finalisation, BRD v0.16 RV-R1); new SM-AT-12 Daily review and SM-AT-13 Shop open and close, as built.
Model: `DOMAIN_MODEL-attendance.md`. Package 1 machines (SM-1 to SM-7) in `STATE_MACHINES.md` are unchanged. Roles and permission codes: `PERMISSION_MATRIX.md` (Package 2 section).

Common to all machines (same as Package 1):
- **Idempotency:** repeating a transition that has already happened returns the current state and changes nothing.
- **Concurrency:** each record carries a version number; a transition based on an old version is refused as a conflict.
- **Audit:** every transition writes an audit entry in the same transaction (BR-AT-23).
- **Recalculation:** any transition that changes a day's inputs queues that day in the same transaction (outbox).
- **Lock:** a transition that would change a locked date either is refused (settings and schedules) or posts an Adjustment (punches, decisions, corrections) — BR-AT-18.

Raw punches, manual punches, adjudications, day overrides and adjustments have **no lifecycle**: they are append-only records (ATQ-01). Day *statuses* (present, half day, absent…) are values on a result version, not states.

---

## SM-AT-1 Settings version (PolicySetVersion; also ShiftVersion and PeriodSettings)

States: **Draft → Pending approval → Scheduled → Active → Superseded**; **Pending approval → Rejected → (edit) Draft**; **Draft / Scheduled → Discarded**.

| Transition | Actor | Preconditions | Effect |
|---|---|---|---|
| create → Draft | HR Manager or Org Admin (`attendance.policy.manage`) | Values pass validation (BR-AT-14 etc.) | Nothing changes results |
| Draft → Pending approval | Same | Maker-checker on (AC-04) | Approver told |
| Draft → Scheduled | Same | Maker-checker **off**. Effective date not in a locked period | — |
| Pending → Scheduled | Org Admin (`attendance.policy.approve`) | Approver ≠ author 🔒. Effective date still not locked | — |
| Pending → Rejected | Org Admin | Reason | Author told |
| Scheduled → Active | System, at the effective date | — | Previous version → Superseded; PolicyChanged; affected open days recalculated |
| Scheduled → Discarded | Author or Org Admin | Not yet Active | — |

Effective today or earlier (back-dated into open periods, ATT-19): Scheduled → Active at once.

## SM-AT-2 Device

States: **Active ⇄ (online / offline, derived)**, **Active → Inactive** (terminal).

| Transition | Actor | Preconditions | Effect |
|---|---|---|---|
| register → Active | HR Manager (`attendance.device.manage`) | Serial unused in the organisation | Token shown once |
| rotate token | HR Manager | Active | Old token rejected at once; new one shown once |
| online → offline | System | No contact for PC-10 minutes | DeviceOffline, one alert |
| offline → online | System | Contact received | DeviceOnline |
| Active → Inactive | HR Manager | — | Token rejected; device kept for history |

## SM-AT-3 Geo-fence

States: **Draft → Active → Inactive**. Editing an Active fence adds a version (valid from now); the state stays Active.

| Transition | Actor | Preconditions | Effect |
|---|---|---|---|
| create → Draft | HR Manager (`attendance.fence.manage`) | Radius 20–5,000 m; ≤ 10 fences per branch | Can be tested, not used for punches |
| Draft → Active | HR Manager | — | Used from now |
| Active → Inactive | HR Manager | — | Not used for punches from now; old punches keep their check |

## SM-AT-4 Flagged punch review

States: **Pending → Approved**, **Pending → Rejected**. Both final (DQ-AT-04).

| Transition | Actor | Preconditions | Effect |
|---|---|---|---|
| open → Pending | System | Punch stored with a flag needing a decision | Punch counts provisionally (DEC-18); NT-08 |
| Pending → Approved | Anyone with `attendance.punch.review` and the employee in scope | Actor ≠ the person who punched 🔒 | Flag cleared |
| Pending → Rejected | Same | Reason | Exclude adjudication; day recalculated (or Adjustment if locked) |

## SM-AT-5 Regularisation request

States: **Pending (level 1) → Pending (level 2) → Approved**, **Pending → Escalated → …**, **→ Rejected**, **→ Rejected (auto)**, **→ Withdrawn**, **Approved → Cancelled**.

| Transition | Actor | Preconditions | Effect |
|---|---|---|---|
| raise → Pending | Employee (own) or HR on behalf (`attendance.regularisation.request`) | Type enabled; date within RG-04 days and not locked; under RG-03 limit or RG-08 = HR only (routes to HR) | Approver told. RG-06 type → Approved at once |
| Pending → Pending (level 2) | Level-1 approver | RG-05 = two levels | HR told |
| Pending → Approved | Approver at the last level (`attendance.regularisation.approve`) | Approver ≠ raiser 🔒; date still not locked | Manual punches / adjudications written; day recalculated |
| Pending → Rejected | Approver | Reason | — |
| Pending → Escalated | System | No action within RG-07 days, RG-07 = escalate | Next approver (HR, then Org Admin) |
| Pending → Approved / Rejected (auto) | System | RG-07 = auto-approve / auto-reject | As above, actor "system" |
| Pending / Escalated → Withdrawn | Raiser | Before a decision | — |
| Approved → Cancelled | HR Manager (`attendance.regularisation.cancel`) | Reason; date not locked | Its manual punches voided, adjudications reversed; day recalculated |

## SM-AT-6 Optional holiday pick

States: **Pending → Approved / Rejected / Withdrawn**; **Approved → Cancelled**.

| Transition | Actor | Preconditions | Effect |
|---|---|---|---|
| pick → Pending | Employee | Within HD-01 for the year; holiday is optional and in the branch calendar | Manager told |
| Pending → Approved / Rejected | Manager (`attendance.optional_holiday.approve`) | Approver ≠ employee 🔒 | Approved: the date is a holiday for that employee; recalculated |
| Pending → Withdrawn | Employee | — | — |
| Approved → Cancelled | Employee | Before the date | Working day again; pick freed |

## SM-AT-7 Shift change or swap request

States: **Pending → Approved / Rejected / Withdrawn**. Only when SH-12 is on.

| Transition | Actor | Preconditions | Effect |
|---|---|---|---|
| raise → Pending | Employee | Future date; shift(s) allowed for both people (swap) | Manager told; colleague told (swap) |
| Pending → Approved | Requester's manager | Approver ≠ requester 🔒; dates still open | Roster entries written for both sides |
| Pending → Rejected / Withdrawn | Manager / requester | — | — |

## SM-AT-8 Day result

Revised 21 December 2026: there is no daily finalisation (BRD RV-R1). The hourly Finaliser (J-AT1) is retired.

States: **Open → Locked**. While Open, a day is recalculated whenever an input changes; its exceptions go to the daily review (SM-AT-12).

| Transition | Actor | Preconditions | Effect |
|---|---|---|---|
| calculate → Open | System | Date within employment (BR-EM-22) | New version, unless the input fingerprint (inputs plus engine number) is unchanged |
| Open → Open | System | An input changed (punch, approval, review outcome, settings, a rule change that bumps the engine number) | New version |
| → Locked | System | Its lock unit leaves Open (monthly lock, not built yet) | Further changes → Adjustments (shadow) |
| Locked → Open | System | Its lock unit steps back to Open | Recalculated |

## SM-AT-9 Lock unit (period × branch)

States: **Open → Attendance locked → Finalised → Marked as paid**; each can step back one state.

| Transition | Actor | Preconditions | Effect |
|---|---|---|---|
| Open → Attendance locked | HR Manager with the branch in scope (`attendance.period.lock`), or system (PL-04 automatic) | PL-05 checklist rule; period end has passed | Period-end rules run; results frozen; payroll input produced; NT-09 |
| Locked → Finalised | HR Manager (`attendance.period.lock`) | — | (V2: final pay values) |
| Finalised → Marked as paid | HR Manager | — | — |
| any → one step back | Org Admin (`attendance.period.step_back`) 🔒 | Reason (DQ-AT-02) | Back to Open: affected days recalculated, and Adjustments already posted from this period's shadows stay (a new shadow difference corrects them) |

"Lock organisation" / "lock branch" = the same transition on every matching unit, in one request; units that fail their checklist are listed and stay Open (DEC-49).

## SM-AT-10 Imports (roster upload, punch import)

Same as Package 1 SM-7 (bulk import): **Received → Processing → Completed** (with row outcomes) / **Failed**.

## SM-AT-11 Waiver

States: **Active → Withdrawn**. Both transitions by HR Manager (`attendance.waiver.manage`); each recalculates the affected days.

## SM-AT-12 Daily review (per employee and date)

States: **Not an exception → Yet to review → Reviewed**, with **Reviewed → Reviewed** when the outcome is changed.

| Transition | Actor | Preconditions | Effect |
|---|---|---|---|
| calculate → Yet to review | System | The day is absent, late or early, or carries a punch flag (punch_flags_sql!) — repeat punches and automatic permissions are not exceptions | Listed in its tab (Leave, Late & early, Punch review) with a suggested outcome |
| calculate → Not an exception | System | None of the above | Not listed |
| Yet to review → Reviewed | Reviewer in scope with `attendance.regularisation.approve` (RV-01; HR sees all) | Outcome is one the row offers | `day_reviews` row saved; the day is recalculated with the outcome (present, informed or uninformed leave, permission, mark, half day; flagged and accepted keep the calculation) |
| Reviewed → Reviewed | Reviewer | — | New outcome replaces the old; logged |
| Reviewed, inputs change | System | Day recalculated | The saved outcome stays; the new suggestion is shown beside it |
| → Locked | System | Monthly lock | No further review |

Outcomes: present, informed_leave, uninformed_leave, permission, mark, half_day, flagged (punch issues: keep the calculation, list as Irregular Punch), accepted (kept for reviews saved before 21 December 2026; no longer offered for punch issues).

## SM-AT-13 Shop open and close (per branch and date)

States: **Open → Closed → Open**.

| Transition | Actor | Preconditions | Effect |
|---|---|---|---|
| Open → Closed | User with `attendance.shop.manage` for the branch | Press-and-hold confirmation of more than 5 seconds | The days of everyone still in are recalculated with the close time as their check-out (SC-02 designations exempt); app and web check-ins refused; device punches kept and flagged `after_shop_closed` |
| Closed → Open | Same | — | Check-ins allowed again |
| Closed → Open (next day) | System | New date | — |
