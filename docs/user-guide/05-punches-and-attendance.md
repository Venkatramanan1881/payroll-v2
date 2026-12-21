# 5. Punches and daily attendance

**Who:** HR (uploading), managers (looking).
**Where:** **Attendance → Daily attendance**.

## 5.1 Where punches come from

A **punch** is one moment a person was recorded as coming or going. HRMS takes punches from:

| Source | How |
|---|---|
| **Biometric machine** (fingerprint or face) | Export the report from the machine software and upload it (5.2). |
| **Phone** | The employee presses **Punch** on **My day**. HRMS checks they are at the branch (geo-fence) if your rules say so. |
| **Web** | Same **Punch** button, on a computer. |
| **Manual** | HR adds a punch for someone (chapter 7). |

HRMS does **not** need IN and OUT marked. It works out in and out from the order of the punches and the shift.

## 5.2 Uploading the machine file

1. **Attendance → Daily attendance → Import** (or **Daily review → Upload attendance**).
2. Choose the file exactly as the machine software saved it: Excel (`.xls`, `.xlsx`) or `.csv`. Don't retype or rearrange it.
3. HRMS **recognises the layout by itself** and tells you which one it found, how many punches, how many people and which dates.
4. If some codes in the file don't match any employee, HRMS lists them. Usually the person's **Enrolment ID** is not filled in (chapter 3.5).
5. Confirm. The punches are saved and the days are counted in a minute or two.

**Layouts HRMS recognises today:**

| Layout | Usually comes from |
|---|---|
| Log records report (date wise) | Machine logs with a "Date:" line above each day's punches |
| eSSL daily attendance report | eSSL software |
| Petpooja shift wise attendance | Petpooja |
| Punch log (one row per punch) | Most machine software ("transaction log") |
| Daily in / out report | Daily reports with In and Out columns |
| Daily punches report | Daily reports with all punches in a row |
| Monthly attendance grid | Month sheets with one column per day |
| Oneway Total Punches Report | Oneway devices |
| HRMS punch template | HRMS's own template, if nothing else fits |

A workbook with **several sheets** is read sheet by sheet.
Uploading the **same file twice is safe**: punches already in are not added again.

> **Example:** every morning at 9:30 Priya exports yesterday's "Log records" from the machine at MAIN and uploads `20.12 LOG.xls`.
> HRMS says: *Log records report (date wise) · 415 punches · 113 employees · 20 Dec 2026 · 2 codes not found: 145, 152*.
> She opens those two employees, fills their Enrolment ID, and uploads the file again. The two people's days now appear.

**"File layout not recognised"?** The file is in a layout HRMS doesn't know yet. Send a copy to your HRMS support contact; new layouts are added without any change on your side. Meanwhile, use the HRMS punch template.

## 5.3 How HRMS counts a day

For each person and day HRMS looks at:

1. **The shift** for that day (roster → weekday shift → usual shift).
2. **The punches** of that day.
3. **Your rules** (policy set): grace minutes, half-day limits, breaks, permissions.
4. **Leave, holidays and weekly offs**.

and gives the day a **status**:

| Status | Short | Meaning |
|---|---|---|
| Present | P | Came and worked enough hours. |
| Half day | HD | Worked only part of the day (by your half-day rule). |
| Absent | A | No punches and no approved leave. |
| Weekly off | WO | The person's off day. |
| Holiday | H | A holiday on the calendar. |
| Leave | (type code, e.g. CL) | Approved leave. |

Plus **flags** for things to look at: late, early, missed punch, too many punches, long break, and so on.

**No punch and no leave = Absent, at once.** If the person was really on leave, they (or HR) can still apply for that day and it changes to Leave. The day's note says until when leave can still be applied.

Days are counted **again by themselves** whenever something changes: a late punch arrives, a leave is approved, a shift is changed, a rule is changed. You never press "recalculate".

> **Example:** shift 9:30 – 7:30, grace 10 minutes, half day if less than 5 hours.
> - Ravi: 9:36 and 7:41 → **Present**, not late (inside grace).
> - Selvi: 9:52 and 7:35 → **Present**, flagged **Late** 22 minutes.
> - Kumar: 9:31 only → **Missed punch** (no out). Goes to the Daily review.
> - Meena: 9:30 and 1:45 → **Half day** (4 h 15 m).
> - Arun: no punches, no leave → **Absent**.

## 5.4 The Daily attendance screen

Pick a date (and branch). Each row is one person: shift, first in, last out, hours, status and flags.
The tabs at the top: **Yet to review**, **Reviewed**, **OK** (nothing to look at).

Click a row to open the **day panel** on the right. It shows each punch with its time and source, and the working of the day. From here, if you are allowed, you can:

| Action | Use it when |
|---|---|
| **Add punch** | A punch is missing (forgot to punch, machine was off). |
| **Exclude punch** | A punch is wrong (punched twice by mistake). It stays in the record but is not counted. **Count again** undoes it. |
| **Mark Full Day / Half Day / Absent / Week Off** | You decide the day yourself (an override). A reason is needed. |
| **Add Working Hours** | Worked outside, no punches (for example a delivery trip). |
| **Add Penalty** | Your rules allow a manual cut for this day. |

Every change keeps the old values and asks for a reason. Nothing is deleted.
