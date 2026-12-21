# Data Dictionary — Leave (C08)

Revision 1 · 21 December 2026. Written after the build, from migrations `0029_leave`, `0030_review_leave`, `0031_leave_period_lapse` and `0038_weekday_shifts_encash_frequency`. If this page and a migration disagree, the migration is the source and this page is wrong.
Stories: `../product/USER_STORIES/LV-leave.md`. Rules: BR-LV-01, BR-LV-02 in `../product/BUSINESS_RULES.md`.

Conventions as in [DATA_DICTIONARY.md](DATA_DICTIONARY.md): **PK** primary key, **FK** foreign key, **UQ** unique, **NN** not null. Every table has `org_id` and row-level security by organisation (TSD 4.1); foreign keys include `org_id`, so a row can never point into another organisation.

## Types (enums)

| Type | Values | Meaning |
|---|---|---|
| `leave_credit_method` | none, yearly_grant, monthly, quarterly, days_worked | LM-02. none = no credits (unpaid types) |
| `leave_year_end` | lapse, carry_forward, encash, carry_then_encash | LM-06 |
| `leave_joiner_rule` | prorated, full, none | LM-04, LM-R11 |
| `leave_state` | pending, escalated, approved, rejected, auto_rejected, withdrawn, cancelled | Request lifecycle (below) |
| `leave_entry_kind` | opening, grant, accrual, joiner, debit, reversal, adjustment, carry_in, carry_out, lapse, encash | Ledger line kinds |

## `leave_types`
One row per leave type of an organisation. **UQ** `(org_id, code)`, `(org_id, lower(name))`.

| Column | Type | Null | Rule / default |
|---|---|---|---|
| id | uuid | NN | PK |
| org_id | uuid | NN | FK → organisations |
| code | text | NN | `^[A-Z0-9]{1,8}$`; never changes |
| name | text | NN | not blank |
| paid | boolean | NN | true. Unpaid ⇒ credit_method = none |
| half_day | boolean | NN | true (LM-08) |
| credit_method | leave_credit_method | NN | monthly (LM-02) |
| credit_days | numeric(5,2) | NN | 0; 0–366; days per grant / period, or per `days_worked_per_credit` |
| days_worked_per_credit | integer | | 1–366; required when days_worked |
| credit_at_start | boolean | NN | false = credited at period end (LM-03) |
| joiner_rule | leave_joiner_rule | NN | prorated (LM-04; the joiner pop-up's default) |
| max_balance | numeric(5,2) | | ≥ 0; NULL = no cap (LM-05) |
| year_end | leave_year_end | NN | lapse (LM-06) |
| carry_max | numeric(5,2) | | ≥ 0; NULL = all |
| encash_max | numeric(5,2) | | ≥ 0; NULL = all; the most each time (LM-33) |
| encash_rate | numeric(4,2) | NN | 1; > 0 and ≤ 10; × one day's pay |
| encash_frequency | text | NN | yearly; weekly / monthly / quarterly / yearly (0038, LM-06b) |
| negative_allowed | numeric(5,2) | NN | 0 (LM-07) |
| min_notice_days | integer | NN | 0; 0–365 (LM-09) |
| max_consecutive_days | integer | | 1–366; NULL = no cap (LM-10) |
| back_date_days | integer | | 0–366; NULL = not allowed (LM-11) |
| sandwich | boolean | NN | true = covered by the sandwich rule when it is on (LM-19) |
| employee_type_ids | uuid[] | NN | {} = every employee type (LM-01) |
| category_ids | uuid[] | NN | {} = every category |
| after_probation | boolean | NN | false |
| lapse_each_period | boolean | NN | false (0031). Only with monthly / quarterly, credit_at_start and year_end lapse |
| state | item_state | NN | active / inactive |
| row_version | integer | NN | If-Match |
| created_at, updated_at | timestamptz | NN | now() |

## `leave_joiner_choices`
How a mid-period joiner's first month and first year are credited (LM-R11). **PK** `(org_id, employee_id)`.

| Column | Type | Null | Rule / default |
|---|---|---|---|
| employee_id | uuid | NN | FK → employees |
| month_rule | leave_joiner_rule | NN | |
| year_rule | leave_joiner_rule | NN | |
| decided_by | uuid | | current user |
| decided_at | timestamptz | NN | now() |

## `leave_requests`
One request for one type over a date range. Indexes: open requests by state; by employee and date.

| Column | Type | Null | Rule / default |
|---|---|---|---|
| id | uuid | NN | PK |
| employee_id | uuid | NN | FK → employees |
| leave_type_id | uuid | NN | FK → leave_types |
| from_date, to_date | date | NN | to ≥ from; one leave year (API) |
| first_day | text | NN | full / first_half / second_half; first_half only for a one-day request |
| last_day | text | NN | full / first_half; first_half only when more than one day |
| days | numeric(6,2) | NN | ≥ 0; what is debited |
| reason | text | NN | not blank |
| raised_by | uuid | NN | current user |
| on_behalf | boolean | NN | false; true when HR applied |
| source | text | NN | request / daily_review |
| levels | smallint | NN | 1 or 2 (LM-13 at the time of the request) |
| current_level | smallint | NN | 1..levels |
| state | leave_state | NN | pending |
| escalated_at | timestamptz | | |
| cancelled_by, cancelled_at, cancel_reason | | | required together when cancelled |
| row_version | integer | NN | If-Match |

Lifecycle: **pending** → approved (last step) / pending at level 2 (manager approved, two steps) / rejected (reason) / withdrawn (by the requester) / escalated, approved or auto_rejected (nightly, LM-13). **escalated** → approved / rejected by HR. **approved** → cancelled (reason; employee before it starts, HR any time before the lock).

## `leave_request_days`
The request's days as planned at saving. **PK** `(request_id, work_date)`.

| Column | Type | Null | Rule |
|---|---|---|---|
| work_date | date | NN | |
| portion | text | NN | full / first_half / second_half |
| kind | text | NN | leave / off (weekly off or holiday, not counted) / sandwich (counted, LM-16–20) |
| counted | numeric(3,1) | NN | 0, 0.5 or 1 |
| paid | boolean | NN | |

## `leave_decisions`
Every approve, reject, escalate or automatic decision. Rows can never be changed or deleted (trigger).

| Column | Type | Null | Rule |
|---|---|---|---|
| id | bigint | NN | identity |
| request_id | uuid | NN | FK → leave_requests |
| level | smallint | NN | 1 or 2 |
| action | decision_action | NN | |
| actor_id | uuid | | NULL = the system (LM-13); required for approve / reject |
| reason | text | | required for reject |
| decided_at | timestamptz | NN | now() |

## `leave_ledger`
Every change to a balance. A balance = the sum of `days` for employee, type and leave year. Rows can never be changed or deleted (trigger).

| Column | Type | Null | Rule |
|---|---|---|---|
| id | bigint | NN | identity |
| employee_id | uuid | NN | FK → employees |
| leave_type_id | uuid | NN | FK → leave_types |
| leave_year | date | NN | first day of the leave year (OR-01) |
| kind | leave_entry_kind | NN | |
| days | numeric(6,2) | NN | + credit, − debit |
| period | date | | the credit / lapse / encash period |
| request_id | uuid | | required for debit and reversal |
| encash_rate | numeric(4,2) | | encash lines: × one day's pay, for payroll |
| note | text | | required for opening and adjustment |
| created_by | uuid | | current user (NULL for the nightly run) |
| created_at | timestamptz | NN | now() |

**UQ** `(employee_id, leave_type_id, kind, period)` for grant, accrual, joiner, carry_in, carry_out, lapse and encash: each is posted once per period (BR-LV-02, AC-LV-04.6).

## Linked columns elsewhere
- `day_reviews.leave_type_id` (0030): the leave type of an Informed leave outcome in the daily review; only with outcome informed_leave.
- Policy set settings (attendance policy versions, JSON): `leave_levels`, `leave_no_action`, `leave_no_action_days` (LM-13), `sandwich`, `sandwich_sides`, `sandwich_one_side`, `sandwich_counts_as` (LM-16–20), `punch_on_leave` (LV-01), `uninformed_leave_debits_leave`, `uninformed_leave_extra_cut_days` (UL-01, UL-02).
- Organisation settings: `leave_year_start_month` (OR-01, default April).
