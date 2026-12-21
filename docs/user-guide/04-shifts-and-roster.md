# 4. Shifts and roster

**Who:** HR, or the store manager if allowed.
**Where:** **Shifts & roster**.

## 4.1 What a shift is

A shift says **when a person should work**: start time, end time and breaks. HRMS compares the punches with the shift to decide late, early, half day and so on.

## 4.2 Creating a shift: the quick way

1. **Shifts & roster → Shifts → New shift**.
2. Pick a **ready-made shift** from the buttons at the top: **Day 9 am – 6 pm, 1 h lunch**, **Shop 10 am – 9 pm, 1 h break**, **Morning 6 am – 2 pm**, **Evening 2 pm – 10 pm**, **Night 10 pm – 6 am**. The form fills in for you.
3. Change the times if yours are different. The **code** and **name** fill themselves from the times (for example code `0930-1930`). You can change them. A sentence under the form says in plain words what the shift will do — read it to check.
4. **Create**.

That is enough for most shifts. Everything else is under **More options**, folded away, with sensible defaults.

> **Example:** Lakshmi Stores' billing staff work 9:30 AM to 7:30 PM with a one-hour lunch.
> New shift → Day → start 9:30, end 7:30 PM → break 60 minutes → Create.

## 4.3 Shift types

| Type | Use it when | Example |
|---|---|---|
| **Fixed** | Start and end are the same every day. | 9:30 AM – 7:30 PM |
| **Flexible** | Hours matter, not the exact start. | Any 8 hours between 7 AM and 9 PM |
| **Flexible + core** | Flexible, but everyone must be there in the core hours. | 8 hours, always present 11 AM – 4 PM |
| **Split** | Two parts in a day with a long gap. | 9 AM – 1 PM and 5 PM – 9 PM |

A shift that ends after midnight (10 PM – 6 AM) is a **night shift** by itself; the day counts on the date it starts.

## 4.4 Breaks

| Break kind | Meaning | Example |
|---|---|---|
| **Fixed** | At a set time. | Lunch 1:00–1:45 PM |
| **Flexible** | A number of minutes the person takes when they like. You can also say **Take it between** two times. | 45 minutes, taken between 12:30 and 3:30 PM |

If someone takes a flexible break outside the "take it between" times, the day is flagged **Break outside its time** in the Daily review. The window must be at least as long as the break.

## 4.5 Changing a shift later

Open the shift → **New version** → choose the date it starts → change → **Save version**. Days before that date keep the old times. This keeps past attendance correct.

## 4.6 Giving people their shift

There are three ways. Use the one that suits you.

### A. Usual shift on the employee (best for most people)

Profile → **Attendance setup** → **Shift** → choose → Save. This shift applies every working day until changed.

### B. A different shift on some weekdays

Same place: tick **Different shift on some days** and choose a shift for each day, Monday to Sunday. Leave a day empty to use the usual shift.

> **Example:** Meena works the Day shift on weekdays but Evening on Saturday and Sunday.
> Usual shift Day → tick "different shift on some days" → Sat: Evening, Sun: Evening → Save.

### C. The roster (for changes on particular dates)

Use the roster when shifts change week to week. See 4.7.

**Which one wins?** For any date: a **roster** entry for that date wins → else the **weekday** shift → else the **usual** shift.

## 4.7 The roster

**Where:** **Shifts & roster → Roster**. Pick branch and dates at the top. Three views:

| View | Good for |
|---|---|
| **Grid (2 weeks)** | Seeing and changing many people and days at once, like Excel. |
| **Dropdown (date range)** | Giving one or many people a shift from a date to a date. Leave the **To** date **empty** to make it their new usual shift from that date on. |
| **Week pattern (Mon–Sun)** | Setting each person's shift for each weekday. |

### Working in the grid like Excel

- Click a cell → choose the shift.
- Select cells with the mouse (or Shift + click) → **Ctrl + C** to copy, **Ctrl + X** to cut, **Ctrl + V** to paste somewhere else.
- You can also copy a block from Excel (shift codes, one per cell) and paste it straight into the grid.
- **Copy week** copies a whole week to the next week(s).
- **Rotation** sets a repeating pattern, one shift per week (for example Morning one week, Evening the next), for up to 26 weeks, with the weekly off days.
- **Week off** in a cell makes that day the person's weekly off.

> **Example:** next week Kumar and Selvi swap: Kumar to Evening, Selvi to Morning, Monday to Saturday.
> Grid → select Kumar's 6 cells → choose Evening → select Selvi's 6 cells → choose Morning. Done.

> **Example (empty To date):** from 1 January, everyone in Billing moves to the new 10 AM shift for good.
> Dropdown view → tick all Billing staff → shift 10 AM → From 1 Jan → To: leave empty → Assign.

### Past dates are locked

By default you **cannot** change shifts for dates already gone. Those cells look greyed out. This protects attendance that is already counted.
If HR must fix an old shift (to correct the attendance), an admin can allow it: **Settings → Employee settings → Allow shift changes on past dates** (turn it on). Change the shift; HRMS recounts those days by itself. Then switch the setting back off.

## 4.8 Shift requests

Employees can ask to swap or change a shift from **Me → My roster**. Managers see them in **Shifts & roster → Shift requests** → **Approve** or **Reject**.

## 4.9 Roster import

For big rosters made in Excel: **Shifts & roster → Roster import** → **Template** → fill employee code, date, shift code → upload. Errors come back with reasons, like the employee import.
