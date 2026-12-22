# 16. For the vendor: the vendor console

**What it is:** the vendor console is where the HRMS team runs every client organisation: creating them, setting their plan and employee limit, helping them, and checking what has happened in any of them.

**Who does it:** the HRMS team's own staff (vendor accounts). Client staff never see the vendor console.

**Where:** sign in at **/vendor/login** with your email, password and the 6-digit code from your authenticator app. Vendor sessions last one hour.

---

## 16.1 The console page

The page shows a tile for each organisation (headcount against the limit, present yesterday, last punch, devices, users), then the **Organisations** table and the **Plans** table.

The buttons at the top are **Audit log**, **New plan** and **New organisation**.

## 16.2 Organisations

| To… | Do this |
|---|---|
| Add a client | **New organisation** → code, name, plan, employee limit, what happens over the limit, the first admin's email and name → save. HRMS emails the admin a sign-in link within a couple of minutes; it opens their invitation. The link is also shown with **Copy**, so you can send it on WhatsApp too. |
| Send the invitation again | On the organisation's tile → **Invite link** (shown until the admin accepts) → **Copy** and send it yourself. This does not send another email. |
| Change plan or limit | Organisations table → **Edit**. |
| Stop a client using HRMS | **Suspend**, with a reason. Their punches are still stored; their users can only view. **Reactivate** brings them back. |
| Help a client | **Log in** opens the organisation as its first admin for one hour. Every sign-in is written to the client's audit log. |

## 16.3 Plans

**New plan** → code (small letters, digits or _), name, whether the mobile app is included. **Retire** stops a plan from being picked for new organisations. Organisations already on it keep it.

## 16.4 Audit log

**What it is:** every change made in every client organisation, in one list, and a second list of what the HRMS team itself did. Nothing in either list can be changed or deleted.

**Where:** vendor console → **Audit log**. There are two tabs, **Organisations** and **Vendor actions**.

### Organisations tab

**Steps:**
1. Choose filters. All of them are optional:
   - **Organisations**: one or more (empty = all).
   - **From** and **To**: India dates, both days included.
   - **Action**: for example `employee.status.raise`.
   - **Actor type**: Organisation user, Vendor or System.
   - **Target type**: what was changed, for example `employee` or `organisation`.
2. Click **Search**. The newest entries come first, 100 at a time. Click **Load more** for older ones.
3. Click a row to see the whole entry: who, when, the reason, and what it was **Before** and **After**.
4. **Same request** shows the other entries made by the same click, for example every row changed by one bulk upload.
5. **Export to Excel** downloads every entry that matches your filters.

**Example:** Lakshmi Stores (LKS) says 200 staff were marked as leaving by mistake on 19 December.
- **Organisations** = LKS, **From** = **To** = 19 Dec 2026, **Action** = `employee.status.raise` → **Search**.
- The list shows who raised the exits and at what time. Open one to see the reason they gave.
- **Export to Excel** gives you the full list to share with the client.

**Good to know:**
- With no organisation chosen, one search can cover at most 92 days. Choose an organisation to search further back.
- An export holds up to 50,000 entries. If more match, choose an organisation or shorter dates.
- **Clear filters** goes back to everything.

### Vendor actions tab

This tab shows what the HRMS team did:
- organisations created, changed, suspended or reactivated
- invitation links issued
- sign-ins to an organisation
- plans created, changed or retired
- every search and export of the audit log, with the filters used

You can filter by date, vendor user, action and organisation.

**Good to know:** your own searches show up here too. That is deliberate: it records who looked at client data and when.
