# User Stories and Acceptance Criteria — Leave (C08)

Revision 1 · 21 December 2026 (BRD v0.17). Status: **written after the build, for approval.**
Sources: BRD v0.17 §9.8 (LM-R1–R12, LM-01–33, LM-06b).

**Written after the build.** The leave module (types, requests, approvals, balances, credits, joiner credit, adjustments, year end) went live on 20–21 December 2026 from BRD §9.8 without a stories file. US-LV-01 and 02 record the 21 December changes; US-LV-03 to US-LV-13 (Revision 2, same day) record the rest of the module as it is built and live, so it can be approved and tested against. Where the BRD asks for more than is built, the story says so under **Not built yet**.

Revision 2 · 21 December 2026: US-LV-03 to US-LV-13 added.

Acceptance criteria are written Given / When / Then. Rules BR-LV-nn are in `../BUSINESS_RULES.md`.

### US-LV-01 Encashment paid out weekly, monthly, quarterly or yearly [C]
As an **HR Manager**, I want to pay unused leave out every week, month or quarter, not only at year end, so that staff who are paid out regularly get it with that period's pay.
Source: LM-06, LM-06b, LM-33.

- **AC-LV-01.1** Given a leave type whose year end is Encash, then I can choose Paid out: every week / month / quarter / year. Default every year. For other year-end choices it is always yearly and not shown.
- **AC-LV-01.2** Given weekly, monthly or quarterly, when a period ends, then the night after (the nightly credit job) each employee's unused balance of that type, up to the encashment maximum each time, is posted as an encashment for payroll at the type's rate, dated to the period. Weeks run in 7-day blocks from the start of the leave year; the last block ends with the year.
- **AC-LV-01.3** Given a period already paid out, then it is never paid out again, even if the job runs twice or is recalculated (one encashment per employee, type and period).
- **AC-LV-01.4** Given a balance of zero or less for the period, then nothing is posted.
- **AC-LV-01.5** Given yearly, then encashment happens at year end as before (LM-06).
- **AC-LV-01.6** Given any other value than weekly, monthly, quarterly or yearly, then the type is not saved.

### US-LV-02 Simple leave type set-up [C]
As an **HR administrator who is not a specialist**, I want to set up a leave type from a starting point, so that I don't have to understand every rule first.
Source: LM-R12, G11.

- **AC-LV-02.1** Given New leave type, then I can start from Casual, Sick, Earned, Paid out every month, or Loss of pay, and change what differs.
- **AC-LV-02.2** A plain summary under the form says what the type does (paid or not, how it is credited, what happens at year end and how often it is paid out).
- **AC-LV-02.3** Rarely used options ("Asking for it", "Who gets it") are folded under their headings.
- **AC-LV-02.4** Every field keeps its ⓘ help with an example (AC-AT-47.1).

### US-LV-03 Set up leave types [C]
As an **HR Manager**, I want to create the organisation's own leave types, so that leave follows our policy, not a fixed list.
Source: LM-R1, LM-R10, LM-01, LM-05, LM-07–11, LM-19, LM-33.

- **AC-LV-03.1** Given a new organisation, then it has no leave types; HR creates each one (LM-R10).
- **AC-LV-03.2** Given a new type, then it needs a code (1–8 capital letters or digits) and a name, each unique in the organisation; the code never changes.
- **AC-LV-03.3** For each type HR chooses: paid or unpaid; half days allowed; who gets it (employee types, categories, only after probation; empty = everyone); the most that can be held (empty = no cap); how far below zero the balance may go (default 0); the days of notice needed (default 0); the most days in one request (empty = no cap); how many days back a request may be dated (empty = not allowed); whether the sandwich rule covers it.
- **AC-LV-03.4** An unpaid type has no credits (credit method none).
- **AC-LV-03.5** Given a type in use, when HR deactivates it, then no new requests can use it; existing requests, balances and history stay. It can be activated again.
- **AC-LV-03.6** Every change is audited.

### US-LV-04 Leave credits [C]
As an **HR Manager**, I want leave credited automatically, so that balances are right without manual entries.
Source: LM-R2, LM-02, LM-03, LM-05.

- **AC-LV-04.1** Given a type credited by yearly grant, then the days are credited on the first day of the leave year (OR-01).
- **AC-LV-04.2** Given monthly or quarterly accrual, then the days are credited at the end of each month or quarter, or at its start where "credit at start" is on.
- **AC-LV-04.3** Given "earned by days worked" (for example 1 day per 20 days worked), then credits follow the days actually worked so far in the year.
- **AC-LV-04.4** Given a maximum balance, then a credit never takes the balance above it; the rest is not credited.
- **AC-LV-04.5** Given "lapse each period" (monthly or quarterly, credited at start, year end lapse), then what is left at the end of each period lapses.
- **AC-LV-04.6** Credits run every night for everyone (and on demand by HR); each employee, type and period is credited once only, however often the run repeats.
- **AC-LV-04.7** Nobody is credited for a period before they joined.

### US-LV-05 Credit for someone who joins mid-month or mid-year [C]
As an **HR Manager**, I want to decide how a new joiner's first month and first year are credited, so that joiners get what our policy says.
Source: LM-R11, LM-04.

- **AC-LV-05.1** Given HR has just added an employee who joins after the first day of a month or of the leave year, then a pop-up asks how the joining month and the joining year are credited: full / pro-rated / none (default: the type's joiner rule, pro-rated).
- **AC-LV-05.2** The choice is kept for that employee and used by the credit run; HR can change it later from the employee.

### US-LV-06 Apply for leave [C]
As an **employee** (or **HR on their behalf**), I want to apply for leave and see before sending how many days it uses, so that I know my balance is enough.
Source: LM-R3, LM-08–11, LM-07.

- **AC-LV-06.1** Given My leave, when I choose a type, dates and, for the first or last day, a half, then a preview shows each day (leave, weekly off or holiday, sandwich) and the days it will use.
- **AC-LV-06.2** The request is refused, with the reason, when: half days are not allowed for the type; I am not eligible or not employed on a date; it crosses into the next leave year (split it); it is dated back further than the type allows; it gives less notice than the type needs; it is longer than the most days allowed; every day is a weekly off or holiday; it overlaps another request (two half days of the same date may be two requests); or the balance, with pending requests, would go further below zero than allowed.
- **AC-LV-06.3** A reason is required.
- **AC-LV-06.4** Given HR applies on someone's behalf, then the request is marked so and follows the same checks and approval.

### US-LV-07 Sandwich rule [C]
As an **HR Manager**, I want weekly offs and holidays between leave days counted as leave where our policy says so.
Source: LM-R5, LM-16–20.

- **AC-LV-07.1** Given the sandwich rule is on in the policy set and the type is covered, when leave falls on both sides of weekly offs or holidays (or one side, if LM-18 is on), then those days are counted as the same leave type or as unpaid (LM-20), and the preview shows them as sandwich days.
- **AC-LV-07.2** Given the rule is off (default), then weekly offs and holidays inside a request are not counted.

### US-LV-08 Approve or reject leave [C]
As a **reporting manager** (then **HR**, where two steps are set), I want to approve or reject leave, so that requests are decided by the right person.
Source: LM-R3, LM-13.

- **AC-LV-08.1** Given one approval step (default), then the employee's reporting manager decides; given two, the manager decides first and then HR. An employee with no reporting manager goes straight to HR.
- **AC-LV-08.2** Given it is not my turn, when I try to decide, then it is refused ("Not your turn").
- **AC-LV-08.3** Rejecting needs a reason.
- **AC-LV-08.4** When the final step approves, then the balance is checked again (it may have changed since the request), the days are debited, the attendance days become leave and are recalculated, and the employee is notified.
- **AC-LV-08.5** Given a request left pending for the set number of days, then the nightly run escalates it to HR, or approves or rejects it automatically, as the policy set says (LM-13, default escalate).
- **AC-LV-08.6** Nobody approves their own request (BR-AT-15).

### US-LV-09 Withdraw or cancel leave [C]
As an **employee**, I want to take back a request, and as **HR**, to cancel approved leave, so that plans can change.
Source: LM-R4.

- **AC-LV-09.1** Given a pending or escalated request, then the employee who raised it can withdraw it; nothing was debited.
- **AC-LV-09.2** Given approved leave that has not started, then the employee can cancel it with a reason; once it has started, only HR can cancel it, before the period is locked.
- **AC-LV-09.3** When approved leave is cancelled, then the days come back to the balance exactly as they were debited and the attendance days are recalculated.

### US-LV-10 Balances, history and adjustments [C]
As an **HR Manager**, I want to see every employee's balance and how it was reached, and correct it with a reason.
Source: LM-R4.

- **AC-LV-10.1** Given Leave balances, then I see each employee's balance per type for a leave year; the employee sees their own in My leave.
- **AC-LV-10.2** Every change to a balance is a ledger line (opening, grant, accrual, joiner, debit, reversal, adjustment, carry in / out, lapse, encash) that can never be edited or deleted; a balance is the sum of its lines.
- **AC-LV-10.3** Given an opening balance or an adjustment (plus or minus), then a note is required and it is audited.

### US-LV-11 Year end [C]
As an **HR Manager**, I want unused leave dealt with at the end of the leave year as each type says.
Source: LM-R7, LM-06, LM-33.

- **AC-LV-11.1** Given year end lapse (default), then the unused balance lapses.
- **AC-LV-11.2** Given carry forward up to N days, then up to N days move into the new year (empty N = all) and the rest lapses.
- **AC-LV-11.3** Given encash, then up to the encashment maximum is posted for payroll at the type's rate and the rest lapses; given carry then encash, then the carry is done first and up to the maximum of the rest is encashed.
- **AC-LV-11.4** Year end runs once per employee and type; running it again changes nothing.

### US-LV-12 Leave from the daily review [C]
As a **reviewer**, I want to turn an absent day into leave from the daily review, so that informed absences need no separate request.
Source: RV-R1–R9, UL-01, UL-02.

- **AC-LV-12.1** Given an absent row, when I choose Informed leave and a leave type, then a one-day approved leave request is created from the review and the day is recalculated.
- **AC-LV-12.2** Given Uninformed leave, then the day is unpaid; it also uses up a leave where UL-01 is on, and extra days of pay are cut where UL-02 is set (default 0).

### US-LV-13 Punches on a day of leave [C]
As an **HR Manager**, I want to know when someone punches on a day they are on leave.
Source: LV-01.

- **AC-LV-13.1** Given approved full-day leave and punches on that day, then the day is flagged for HR to decide (default), or the punches are ignored, as the policy set says (LV-01).

**Not built yet (BRD asks for it):** supporting documents for long leave (LM-12), blocking two types in one stretch (LM-14), leave during notice (LM-15), the uninformed and excess absence cuts (LM-21–27), absconding (LM-29–32), comp-off balances (LM-R8), automatic cancel of leave when full hours are worked (LV-01 third choice), and paying encashment in a pay run (version 2).

