# User Stories and Acceptance Criteria — Vendor Console (V01)

Revision 2 · 22 December 2026: US-VC-03 added (asked for by the owner the same day). Revision 1 · 22 December 2026: US-VC-01, 02 approved and built.
Sources: BRD v0.17 §4.3 (VC-R1–R12, VC-01–05), TB-01; VC-R13 and VC-R14 (BRD v0.18).

Decisions taken 22 December 2026 (the vendor owner):
- The vendor sees every organisation's audit log in full, including before and after values, as the Org Admin does.
- Vendor actions that belong to no organisation (plans) and the vendor's own use of the audit log are stored in a new vendor log.
- Every vendor account can use it. Vendor accounts are the owner's own staff (one or two people); no other company gets vendor access, so no further limit is planned.

**Changes to existing requirements (BRD v0.18):**
- TB-01 adds a second exception: the vendor audit log (VC-R13) reads every organisation's audit log, read-only.
- TSD §4.3 (the vendor gets counts only, no client data) gets the same exception, limited to `app.audit_log`. The vendor database role still gets no access to any other client table.

Acceptance criteria are written Given / When / Then.

### US-VC-01 Audit log across organisations [C]
As a **vendor admin**, I want to search every organisation's audit log in one place, so that I can support clients and look into problems without signing in to each organisation.
Source: VC-R13 (new), TB-01, VC-R6.

- **AC-VC-01.1** Given I am signed in to the vendor console, when I open Audit log, then I see entries from every organisation, newest first, 100 at a time, with Load more.
- **AC-VC-01.2** I can filter by: organisation (one or more; empty = all), from date and to date (India time, both included), action, actor type (user, vendor, system), actor, and target type. Filters combine, and the list shows how many filters are on.
- **AC-VC-01.3** Each row shows the time (India time), the organisation's short code and name, the actor's name and kind (organisation user with their role kind, vendor user, or System), the action, the target type and the reason.
- **AC-VC-01.4** Given I open a row, then I see the whole entry: before and after values, reason, target id and correlation id. Entries with the same correlation id can be shown together ("Same request").
- **AC-VC-01.5** Given a client user's sign-in (an Org Admin, an HR Manager, anyone), when they call the vendor audit API or open the page, then they get 403. Only vendor accounts can use it.
- **AC-VC-01.6** It is read-only. Nothing can be changed or deleted (the audit log's existing triggers stay).
- **AC-VC-01.7** Given filters, when I choose Export, then I get an Excel file of every matching entry (up to 50,000 rows; more than that asks me to narrow the dates), with the same columns as the list plus the before and after values as text.
- **AC-VC-01.8** Given an organisation that is suspended, then its entries still show.
- **AC-VC-01.9** Given a date range of more than 92 days with no organisation chosen, then the search is refused with "Choose an organisation or a shorter range" (keeps the query fast).

### US-VC-02 Vendor log of vendor actions [C]
As a **vendor admin**, I want my team's own actions recorded, so that we can see who changed a plan, an organisation or looked at client logs.
Source: VC-R14 (new), VC-R6.

- **AC-VC-02.1** Given a vendor user creates, edits or retires a plan, then a vendor log entry is written in the same transaction: who, when, action, plan, before and after values.
- **AC-VC-02.2** Given a vendor user creates, edits, suspends or reactivates an organisation, issues an invite link or signs in to an organisation, then a vendor log entry is written too (as well as the entry already written in that organisation's log).
- **AC-VC-02.3** Given a vendor user searches or exports the cross-organisation audit log (US-VC-01), then a vendor log entry records who, when, and the filters used. Opening the next page of the same search is not logged again.
- **AC-VC-02.4** The vendor log never holds passwords, one-time codes, tokens or TOTP secrets.
- **AC-VC-02.5** Vendor log entries can never be changed or deleted (same guard as `audit_log`).
- **AC-VC-02.6** The Audit log page has two tabs: **Organisations** (US-VC-01) and **Vendor actions** (this story), with filters for date range, vendor user, action and organisation.
- **AC-VC-02.7** Client users never see the vendor log.

**Not in this story:** client approval for support sign-in (VC-R6, VC-03) and vendor roles (VC-05), both still to come.

### US-VC-03 Admin invitation sent by email through Firebase [C]
As a **vendor admin**, I want a new organisation's first admin to get the invitation by email, so that I don't have to copy the link and send it myself.
Source: VC-R11 (changed in BRD v0.18), UM-R3 (Firebase sign-in links). Decided 22 December 2026: through Firebase Authentication, not Zoho Mail.

- **AC-VC-03.1** Given Firebase sign-in links are set up (FIREBASE_API_KEY) and no mail service is, when the vendor creates an organisation, then within a couple of minutes Firebase emails the first admin its standard sign-in email, and the link in it opens the invitation page (/accept-invite) for that admin.
- **AC-VC-03.2** Given an Org Admin or HR Manager adds another admin user, then that user gets the same email.
- **AC-VC-03.3** Given the admin has already accepted by the time the email would go, then no email is sent.
- **AC-VC-03.4** The link and the Copy button stay on screen as before (Invite link on the organisation's tile); either way works until the 7 days run out or the admin accepts.
- **AC-VC-03.5** After New organisation, the console says the email is on its way when it will be sent, and asks the vendor to send the link when it won't.
- **AC-VC-03.6** Given a mail service is set up (SMTP or ZeptoMail), then the app's own invitation email is used instead.
- **AC-VC-03.7** Given Firebase fails to send, then the email is retried (up to 10 attempts) and the link on screen still works.

**Known limit:** the email is Firebase's sign-in template ("Sign in to …"), not an invitation-worded email. Its sender name and app name are set in the Firebase console (Authentication → Templates).
**Not in this story:** Invite link on the tile shows the link again but does not send another email.
