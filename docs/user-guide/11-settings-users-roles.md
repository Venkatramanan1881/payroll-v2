# 11. Settings, users and roles

**Who:** the Organisation Admin and HR Manager.
**Where:** the **Settings** button at the bottom of the left rail. The Settings home shows a tile for each area.

## 11.1 The settings areas

| Area | What's inside |
|---|---|
| **Organisation** | Branches, employee types, categories, exit reasons, contractors, payroll groups, custom fields. |
| **Employee settings** | Employee codes, probation, the leave year, shift changes on past dates, and other organisation-wide choices. |
| **Users & access** | Users, roles and permissions. |
| **Attendance** | Break templates, policy sets and their assignments, geo-fences, notifications, settings history. |
| **Leave** | Leave types. |
| **Data** | Bulk import, data backups, audit log. |
| **Appearance** | Your own colour theme and light or dark mode. |

The **audit log** lists every change made in your organisation: who made it, when, and what it was before and after. Nobody can change or delete it. Org Admins see all of it; HR Managers see the entries for employees they look after. Your software vendor can also read it, to help you when something goes wrong.

Every setting has an **ⓘ** with a plain explanation and an example. Settings are kept as **versions** with a start date, so old days keep the rules they were counted with.

## 11.2 Users

There are two kinds of users:

| Kind | Who | Signs in with |
|---|---|---|
| **Admins** | Office staff who manage HRMS (HR, accounts, owners). | Email + password + authenticator code. |
| **Employee users** | Employees, including supervisors and managers who are also on the staff list. | Employee code + PIN. |

**Invite an admin:** **Settings → Users → Invite an admin** → email, name, role, scope → **Send invitation**. They get an email with a sign-in link (subject "Sign in to …"). The link opens their invitation, where they set a password and scan the authenticator QR code. The link works for 7 days.
**Suspend** stops a user signing in; **Reactivate** lets them back.

## 11.3 Roles

A **role** is a set of things a person may do.

| Built-in role | Can do |
|---|---|
| **Organisation Admin** | Everything. |
| **HR Manager** | Everything except approving vendor support access. |
| **Manager** | See their people, approve their leave and corrections, review their attendance. |
| **Employee** | Their own attendance, leave, roster and profile. |

You can make your own roles: **Settings → Roles & permissions → New role** → **Copy permissions from** an existing role, or **Start empty** → tick the permissions → **Create**.

> **Example:** Lakshmi Stores wants a "Store Supervisor" who can do the Daily review and the roster for their branch, but not see Settings. New role → copy from Manager → add "roster: manage" → Create.

## 11.4 Scope: whose data a person sees

When you give someone a role, you also choose its **scope**:

| Scope | Sees |
|---|---|
| **Whole organisation** | Everyone. |
| **Chosen branches** | Only people in those branches. |
| **Chosen departments** | Only those departments. |
| **Their reporting team** | Only the people who report to them (and their teams). |

> **Example:** Gopi, supervisor at ANR, gets role **Store Supervisor** with scope **Chosen branches: ANR**. He sees and reviews only ANR staff.

An employee can be given a role too (for example a senior cashier who reviews attendance). Open **Settings → Users → Employee users**, find them, **Add role**.

## 11.5 Policy sets in short

See chapter 2.6. Remember:
- One **default** policy set covers everyone.
- Extra sets can be **assigned** to a branch, department, category or employee type (**Policy assignments**), or to one person (employee → Attendance setup).
- Changes are made as a **new version** with a start date.
- **Settings history** shows every past version and what changed.

## 11.6 Geo-fences (for phone punching)

**Where:** **Settings → Geo-fences**.
A geo-fence is a circle around a branch on the map. Phone punches from outside it are held for a check (Daily review → **Punch reviews**).
Edit a fence → set the centre (**Use my location** when standing in the shop) and the radius → **Test point** to check → **Save**.

## 11.7 Notifications

**Where:** **Settings → Notifications**. Choose who is told, and how, for each event: a missed punch, a correction or shift request waiting, a shift swap, repeated late or early marks, approvals pending.
