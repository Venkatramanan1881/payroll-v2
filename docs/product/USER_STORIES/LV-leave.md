# User Stories and Acceptance Criteria — Leave (C08)

Revision 1 · 21 December 2026 (BRD v0.17). Status: **written after the build, for approval.**
Sources: BRD v0.17 §9.8 (LM-R1–R12, LM-01–33, LM-06b).

**Gap.** The leave module (types, requests, approvals, balances, credits, joiner credit, adjustments, year end) went live on 20–21 December 2026 from BRD §9.8 without a stories file. This file starts one with the two stories of 21 December. The stories for the rest of the module are still to be written and approved: US-LV-03 onwards.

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
