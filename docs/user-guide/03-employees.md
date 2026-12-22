# 3. Employees

**Who:** HR.
**Where:** **Employees → Employee master**.

## 3.1 The employee list

The list shows everyone with their code, name, branch, department, designation, status and joining date.
Search by name, code or mobile. Use the funnels to see, for example, only the **ANR** branch or only people on **Probation**.
Click a row to open that person's **profile**.

## 3.2 How employee codes are made

**Where:** **Settings → Employee settings → Employee codes**.

| Choice | What happens | Example |
|---|---|---|
| **Automatic** | HRMS gives the next number. | 1, 2, 3… |
| **Custom pattern** | You build the code from parts: your organisation code, the branch code, fixed text, and a running number with a set number of digits. | `LKS` + `-` + `0001` → **LKS-0001**; with the branch: **LKS-MAIN-0001** |
| **Manual** | HR types the code each time. | the machine number, **27** |

Press **Preview next code** to see the next code before you save.
A new pattern applies to **new** employees only. Existing codes are never changed.

> **Example:** Lakshmi Stores wants codes like `LKS0001`. HR chooses Custom pattern → part 1: Text `LKS` → part 2: Running number, 4 digits, start at 1 → separator: none → **Preview next code** shows `LKS0001` → **Save new version**.

## 3.3 Adding one employee

1. **Employees → Employee master → New employee**.
2. **Basic information:** full name (as on the ID proof), gender, date of birth, mobile. The employee code fills itself in, unless codes are manual.
3. **Job & organisation:** joining date, branch, department, designation, employee type, category, reporting manager, payroll group.
4. **Initial status:** **Active**, or **Probation** with the probation end date.
5. **Contact & address** (optional): email, address, emergency contact.
6. **Employee portal:** tick **Give portal access** if the person will see their attendance or punch on the phone. Portal access needs an **email**: the Email field becomes required when you tick it.
7. **Create employee**.

If portal access was ticked, HRMS emails the employee a **sign-in link** (subject "Sign in to …"). They open it on their phone and choose their own 6-digit PIN. No PIN passes through you.

**Leave pop-up:** if the person joins in the middle of a month or of the leave year, HRMS asks how their first month and first year of leave are credited: **Full**, **Pro-rated** (only for the part they work) or **None**. If you are not sure, choose **Pro-rated**.

> **Example:** Anitha joins on 16 December as a Cashier at MAIN. Leave year starts 1 April; Casual leave is 1 day a month.
> Pro-rated: she gets ½ day for December. Full: she gets 1 day. None: nothing for December; she starts getting leave from January.

## 3.4 Adding many employees from Excel

**Where:** **Settings → Bulk import**.

1. Press **Template** to download the Excel template. Fill one row per employee. Keep the column names as they are.
2. **Upload** the file.
3. HRMS checks every row. Good rows are created. Rows with problems are listed. Click **Error file** to download them with the reason next to each row.
4. Fix the error file and upload it again.

> **Example:** you upload 120 rows. 115 are created. 5 fail: 3 have a branch code `TNR` that doesn't exist, 2 have a mobile already used. You add branch TNR, fix the 2 mobiles, upload the 5 rows again.

## 3.5 The employee profile

Open a person from the list. The tabs:

| Tab | What you do there |
|---|---|
| **Overview** | Personal details, current job, status. Edit personal details. |
| **Portal & sign-in** | Give or remove portal access, **Reset PIN**, **Unlock** after wrong tries, reset phone binding, see signed-in devices. |
| **Attendance setup** | The person's **shift**, other shifts they may work, a different shift on some weekdays, the **Enrolment ID** (number on the biometric machine), allowed branches, their own policy set. |
| **Job change** | Promotion, transfer, new department or manager, from a date. |
| **Status** | Notice, long leave, exit, back to active. |
| **Probation** | Probation end date; confirm or extend. |
| **Rejoin** | Bring back someone who left. |
| **History** | Every change ever made, who made it and when. |
| **Custom fields** | Extra fields your organisation added (blood group, uniform size…). |

## 3.6 Changing a job: promotion, transfer, new manager

1. Profile → **Job change**.
2. Choose the **Effective date** (it can be in the future).
3. Change only what changes: branch, department, designation, manager, payroll group.
4. Give a reason → Save.

A future change waits under **Scheduled changes** and happens by itself on that date. You can cancel it before then.

> **Example:** Ravi moves from MAIN to ANR from 1 January. HR makes the change on 20 December with effective date 1 January. Until 31 December Ravi still shows at MAIN; from 1 January his punches count at ANR.

## 3.7 Status: notice, exit, long leave, rejoin

| Status | Meaning |
|---|---|
| **Probation** | New, not yet confirmed. |
| **Active** | Normal working employee. |
| **Notice** | Has resigned, working the notice period. |
| **Long leave** | Away for a long time (for example maternity). |
| **Absconding** | Stopped coming without telling. |
| **Exited** | Has left. No more attendance after the last working day. |

To record an exit: Profile → **Status** → new status **Exited** → **Last working day** → **Exit reason** → Save. Portal access stops after the last day.
If the same person comes back later, use **Rejoin**. Their old history stays; a new employment period starts.

## 3.8 PIN problems: Unlock and Reset PIN

| Problem | What HR does |
|---|---|
| "My account is locked" (5 wrong PINs) | Profile → **Portal & sign-in** → **Unlock**. Or wait 15 minutes. |
| "I forgot my PIN" | They can tap **Forgot PIN? Sign in by email** on the sign-in page themselves. Or Profile → **Portal & sign-in** → **Reset PIN**: they get a sign-in email and choose a new PIN. |
| "I never got the email" | Check the email address on their profile, ask them to look in spam, then **Send sign-in email**. |
| "I have a new phone and can't punch" | Profile → **Portal & sign-in** → **Reset phone binding**. |

## 3.9 Giving portal access to many people at once

On the employee list, tick the people → **Grant portal access** → **Grant access**. Each one with an email gets a sign-in email. People without an email are skipped and listed: add their email (Profile → Personal → Edit, or a bulk upload with the email column) and grant again.

**Good to know:**
- Portal access needs an email. Someone who has access can't have their email cleared: remove access first.
- A few people who got access before this rule may show **no email** in the Portal column. They can still sign in with their PIN; add their email when you can.
