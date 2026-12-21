# 8. Leave and permissions

## 8.1 Words first

| Word | Meaning |
|---|---|
| **Leave type** | A kind of leave: Casual (CL), Sick (SL), Earned (EL), Loss of pay (LOP)… Your organisation makes its own. |
| **Balance** | How many days of a leave type a person has left. |
| **Credit** | Days added to the balance (every month, every year…). |
| **Leave year** | The 12 months leave is counted over. Usually April to March (set in Settings). |
| **Permission** | A short time off (an hour or two) inside a working day. Not leave. |

## 8.2 Setting up leave types (HR, once)

**Where:** **Settings → Leave types → New leave type**.

New organisations start with **no** leave types. Make the ones your policy has.

1. Pick a **ready-made type**: **Casual leave**, **Sick leave**, **Earned leave**, **Paid out every month**, **Loss of pay**. The form fills in.
2. Check the **plain summary** under the form. It says in one paragraph what the type will do. If it reads right, you're nearly done.
3. Change only what differs from your policy.
4. **Save**.

The main choices (rarely used ones are under **More options**):

| Field | Choices | Example |
|---|---|---|
| **Code / Name** | up to 8 letters | `CL` · Casual Leave |
| **Paid** | Paid, from a balance / Unpaid (loss of pay) | Paid |
| **Credit** | Granted at the start of the leave year / Credited every month / every quarter / Earned by days worked / Not credited (HR adds by hand) | Every month |
| **Days credited each time** | number | 1 |
| **Credited on** | The first day / the last day of the period | The last day |
| **Joiners in the middle of a period** | Pro-rated / Full credit / No credit | Pro-rated |
| **Can be taken as a half day** | yes / no | yes |
| **Most days a balance can hold** | empty = no limit | 30 |
| **Notice needed** | days before the leave starts | 0 |
| **Most days in one request** | empty = no limit | 3 |
| **Can be asked for after the day, within** | days; empty = not after the day | 3 |
| **Can go below zero by** | days | 0 |
| **Year end** (unused days) | Lapse / Carry forward up to a limit / Encash up to a limit / Carry forward, then encash | Lapse |
| **Paid out** (encash only) | Every week / Every month / Every quarter / Once a year | Once a year |
| **Each encashed day pays** | times one day's pay | 1 |
| **Who gets it** | employee types, categories, only after probation | All |
| **Sandwich rule** | off days between leave days count as this leave (when the rule is on in the policy) | off |

### Examples

> **Casual leave — 12 a year, 1 a month, lapses.**
> Ready-made **Casual leave** → Credit every month, 1 day, on the last day → Year end: Lapse → Save.
> Anitha gets 1 CL on 30 April, 31 May, 30 June… Unused CL on 31 March is gone.

> **Earned leave — 1 day for every 20 days worked, carry up to 30.**
> Ready-made **Earned leave** → Credit: Earned by days worked, 1 day for every 20 days → Year end: Carry forward up to 30 → Save.
> Ravi works 240 days in a year → 12 EL. He had 25 left, so 25 go to next year (under the 30 limit).

> **One paid leave a month, unused paid out every month.**
> Ready-made **Paid out every month** → Credit every month, 1 day, on the first day → Year end: Encash → Paid out: Every month → Each day pays 1× → Save.
> Selvi doesn't take her December leave. On 1 January, December's 1 unused day is posted as **encashed**, for salary.

> **Loss of pay.**
> Ready-made **Loss of pay**. Unpaid: no balance is kept; each day taken is cut from pay.

After creating types, press **Post credits now** once so everyone gets their first credit straight away. After that, HRMS credits every night by itself.

**Stop using a type:** open it → **Deactivate**. Old leave and balances stay; nobody can apply for it any more.

## 8.3 Applying for leave

### The employee

1. **Me → My leave → Apply for leave**.
2. Choose the **leave type** and the **dates**. For a half day choose **first half** or **second half**.
3. HRMS shows a **preview**: each day, which ones count, how many days will be used, and the balance after.
4. Type a **reason** → send.

HRMS stops the request and says why, if for example: the balance isn't enough, the dates cross into the next leave year (make two requests), notice is too short, it's longer than allowed, it's dated back too far, or all the days are weekly offs or holidays.

> **Example:** Kumar applies CL for Saturday 27 and Monday 29 December. Sunday 28 is his weekly off.
> Preview: Sat — leave (1) · Sun — weekly off (0) · Mon — leave (1) → **2 days**. Balance 5 → 3.
> If the **sandwich rule** is on, Sunday also counts → **3 days**.

### HR on behalf of someone

**Leave & holidays → Leave requests → Apply leave** — choose the employee, then the same steps.
**Apply for many people** — for example, the same day off for a whole team.

## 8.4 Approving leave

**Who:** the employee's **reporting manager**; then HR, if your policy has two steps.
**Where:** **Leave & holidays → Leave requests → Waiting for me**.

Open a request → **Approve**, or **Reject** with a reason.
When approved: the balance goes down, the days on the attendance become leave, and the employee gets a notification.

If nobody acts in the set number of days (default 2), HRMS **escalates** it to HR (or approves / rejects it, if your policy says so).

## 8.5 Changing plans

| Situation | Who | Button |
|---|---|---|
| Not yet approved | the employee | **Withdraw** |
| Approved, leave hasn't started | the employee | **Cancel leave** (with a reason) |
| Approved, already started | HR only | **Cancel leave** (with a reason) |

When approved leave is cancelled, the days come back to the balance and the attendance is counted again.

## 8.6 Balances

**Where:** **Leave & holidays → Leave balances** (HR, managers) · **Me → My leave** (employee).

Each person's balance per leave type for the leave year. Click **View / change** to see every entry that made the balance: credits, leave taken, cancelled, carried in, lapsed, encashed, adjusted. Entries can never be edited or deleted; a mistake is fixed with a new entry.

**Corrections by HR:**

| Entry | Use it for | Example |
|---|---|---|
| **Opening balance (from before)** | Balances from before HRMS. Once, at the start. | Ravi had 18 EL in the old register → opening 18. |
| **Adjustment** (+ or −) | Fixing a mistake. A reason is needed. | +2 CL "Worked on Diwali, given 2 days by MD". |

## 8.7 Leave from the Daily review

In the Daily review, choosing **Informed leave** on an absent day creates a one-day leave and approves it in one step. No separate request is needed. See chapter 6.

## 8.8 Permissions (short time off)

**Where:** **Leave & holidays → Permissions**.

A permission covers a late arrival or early leaving up to a limit (for example 2 per month, up to 60 minutes each — set in the policy set). They come from three places:

- **Automatic** — HRMS uses one by itself when someone is late, within your limits.
- **Daily review** — the reviewer chose **Permission**.
- **Added on behalf** — HR presses **Add permission**.

The screen lists every permission used in the month, by employee.

> **Example:** Selvi comes at 10:20 on a 9:30 shift (50 minutes late). She has 2 permissions a month, up to 60 minutes. HRMS uses 1 permission → not late, not half day. She has 1 left this month.

## 8.9 Not available yet

These are planned but not in HRMS today: supporting documents for long leave, compensatory off (comp-off) balances, automatic absconding alerts, and paying encashment directly in a salary run (it is listed for payroll for now).
