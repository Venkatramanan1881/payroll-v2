# 13. Common problems and fixes

| Problem | Likely reason | Fix |
|---|---|---|
| "File layout not recognised" on upload | The machine report is in a layout HRMS doesn't know yet. | Send the file to HRMS support; meanwhile use the HRMS punch template. (5.2) |
| Upload says some codes were not found | Those people have no **Enrolment ID**, or a different number. | Employee → Attendance setup → Enrolment ID = the machine number → upload again. (3.5) |
| A person shows **Absent** but was at work | Punches not uploaded, or no Enrolment ID, or machine was off. | Upload the file; check the Enrolment ID; or Daily review → **Present**. |
| A person shows **Absent** but was on leave | The leave wasn't applied or approved yet. | Apply / approve the leave; the day changes to leave by itself. |
| Wrong shift on a day | Roster, weekday shift or usual shift is wrong. | Fix it in the roster or on the employee. Past date? See 4.7 "Past dates are locked". |
| Can't change a shift for a past date | Past-date changes are off (the safe default). | An admin turns on **Allow shift changes on past dates**, makes the change, turns it off. |
| Uploaded punches not showing yet | HRMS is still counting (big files take a couple of minutes). | Wait 2–3 minutes and refresh. |
| Employee locked out | 5 wrong PINs. | Employee → Portal & sign-in → **Unlock**. |
| Employee forgot PIN | — | They tap **Forgot PIN? Sign in by email**, or HR uses **Reset PIN** (a sign-in email goes to them). |
| "Add the employee's email first" when giving portal access | Portal access needs an email. | Profile → Personal → **Edit** → Email → Save, then grant again. |
| Employee didn't get the sign-in email | Wrong address, or it went to spam. | Check the email on the profile; ask them to check spam; **Send sign-in email**. |
| Can't clear an employee's email | They have portal access. | Remove portal access first, or keep an email. |
| Employee changed phone, can't punch | Phone binding. | **Reset phone binding**. |
| "Not enough leave" when applying | Balance too low (pending requests also count). | Check **My leave** balance; apply a different type or fewer days; HR can adjust if it's a mistake. |
| "Crosses the leave year" | Dates run into the next leave year. | Make two requests: one up to 31 March, one from 1 April. |
| Leave balance looks wrong | A credit, a lapse or an adjustment. | Leave balances → **View / change**: every entry is listed with the reason. |
| I was signed out | 15 minutes without using HRMS. | Sign in again. Nothing saved is lost. |
| "Someone else changed this" when saving | Two people edited the same record. | Reload the page, make your change again. |
| I can't see a menu | Your role doesn't include it. | Ask your admin to add the permission or role. |
| A new joiner got no leave for the first month | The joiner choice was **None**. | HR changes it on the employee, or adds an **Adjustment**. |
