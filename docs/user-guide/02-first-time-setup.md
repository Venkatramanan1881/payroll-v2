# 2. First-time set-up

**Who:** the Organisation Admin or HR Manager, once, when your organisation starts on HRMS.
**Time:** about one to two hours for a shop of 100 people, if you have the employee list ready in Excel.

Do the steps **in this order**. Each step needs the one before it.

| Step | What | Where | Chapter |
|---|---|---|---|
| 1 | Check your branches | Settings → Branches | below |
| 2 | Departments and designations | Employees → Departments, Designations | below |
| 3 | Employee types, categories, exit reasons | Settings → Employee types, categories & exit reasons | below |
| 4 | How employee codes are made | Settings → Employee settings | 3.2 |
| 5 | Shifts | Shifts & roster → Shifts | 4 |
| 6 | Attendance rules (policy set) | Settings → Policy sets | 2.6 |
| 7 | Holidays and weekly offs | Leave & holidays → Holidays | 9 |
| 8 | Leave types | Settings → Leave types | 8 |
| 9 | Employees (one by one or from Excel) | Employees → Employee master | 3 |
| 10 | Each employee's shift | Employee → Attendance setup, or Roster | 4 |
| 11 | Users and roles | Settings → Users, Roles & permissions | 11 |
| 12 | Punches: the machine or a file | Attendance → Daily attendance → Import | 5 |

## 2.1 Branches

Each shop, office or factory is a **branch**, with a short code (for example `MAIN`, `ANR`), an address and a time zone. Your vendor creates the organisation and the first branch; you can add more.

> **Example:** Lakshmi Stores has `MAIN` (T. Nagar) and `ANR` (Anna Nagar).

## 2.2 Departments and designations

- **Department** – the team: Billing, Sales, Stores, Accounts.
- **Designation** – the job title: Cashier, Sales Executive, Supervisor. A designation can belong to one department.

Open **Employees → Departments**, type the name, **Add**. Same for **Designations**.

## 2.3 Employee types and categories

- **Employee type** – Permanent, Contract, Trainee, Part-time.
- **Category** – any grouping you use, for example Staff and Workers.
- **Exit reasons** – Resigned, Absconded, Terminated, and so on.

These are used later to give leave or rules to only some people (for example, Sick leave only for Permanent staff).

## 2.4 Employee codes

Decide how codes are given (chapter 3.2): **automatic**, your own **pattern** with a prefix (`LKS0001`), or **manual**.

> **Tip:** if your biometric machine already uses numbers (1, 2, 3…), keep **Manual** and enter the same number as the employee code. Then machine punches match people with no extra work.

## 2.5 Shifts

Create your shifts (chapter 4). Most shops need 2 to 4.

## 2.6 Attendance rules (policy set)

A **policy set** is your attendance rulebook: grace minutes, when a late arrival becomes a half day, how breaks count, how many permissions a month, who reviews exceptions, leave approval steps.

1. Open **Settings → Policy sets**. HRMS already made a **default** set for your organisation.
2. Open it → **New version** → change what differs from your rules → **Save draft**, then make it active.
3. Each setting has an **ⓘ** that explains it with an example. Read them; the defaults suit most shops.
4. If one branch or department has different rules, create a second policy set and **assign** it there (**Settings → Policy assignments**).

> **Example:** Lakshmi Stores gives 10 minutes' grace. 3 late marks in a month cut half a day. The Anna Nagar branch opens later, so it has its own set with 15 minutes' grace, assigned to branch `ANR`.

Rules have a **start date**. A change applies from that date; earlier days keep the old rules.

## 2.7 Holidays, leave types, employees, users

Chapters 9, 8, 3 and 11. When employees are in, give each one a shift (chapter 4) and portal access if they will punch on the phone (chapter 3).

## 2.8 You are ready when…

- [ ] Every employee has a **branch**, a **department** and a **shift**.
- [ ] Each employee's **enrolment ID** (machine number) is filled in, if you use a biometric machine.
- [ ] The **policy set** is active.
- [ ] This year's **holidays** are in.
- [ ] **Leave types** are created and credits are posted (Leave types → **Post credits now**).
- [ ] Yesterday's punches are uploaded and **Daily attendance** shows sensible results.
