# Staging and production

| | Production | Staging |
|---|---|---|
| Address | https://payroll.probeyond.in | the `payroll-web-staging` Cloud Run address |
| API / web (Cloud Run) | `payroll-api`, `payroll-web` | `payroll-api-staging`, `payroll-web-staging` |
| Database | Supabase, paid organisation (secret `DATABASE_URL`) | Supabase free plan, separate organisation (secret `STAGING_DATABASE_URL`) |
| Other secrets | `JWT_SECRET`, `TOTP_ENCRYPTION_KEY`, `JOBS_TOKEN`, `FIREBASE_API_KEY` | `STAGING_*` copies with their own values: a staging login never works on production |
| Email | Firebase sign-in links | none: staging never writes to anyone |
| Background jobs | Cloud Scheduler | in-process every 60 s while an instance is up (`OUTBOX_POLL_SECS`) |
| Data | real clients | demo data only, never real client personal data |

Everything runs in Google Cloud project `payroll-516415`, region `asia-south1`. Run the scripts from Git Bash at
the repository root, signed in with `gcloud`.

## Shipping a module

1. Build it on its own branch.
2. If it changes the database: `deploy/migrate.sh staging --apply`.
3. `deploy/deploy.sh staging all` and test it on staging.
4. Merge into `main`.
5. If it changes the database: `deploy/migrate.sh prod --apply`. This backs production up first
   (`db-backup/prod-<date-time>/`) and asks you to type `prod`.
6. `deploy/deploy.sh prod all`. The API goes first. Each new revision starts with no traffic, is checked, and
   only then takes over; the script prints the command to roll back.

Deploying code never changes data. Only migrations do, so:

- **Migrations only add.** New tables, columns and functions are fine. Don't drop or rename anything the running
  app still uses: remove it in a later release, once no deployed code reads it.
- **Back up before every production migration.** `migrate.sh prod --apply` does this; Supabase's daily backups
  are a second copy.
- **Rolling back** the app takes seconds (`gcloud run services update-traffic <service> --to-revisions <rev>=100`).
  The database doesn't roll back, which is why migrations only add.

## Migration files keep their exact bytes

The databases store a checksum of each migration file and refuse to run if a file has changed. `.gitattributes`
pins their line endings to what production applied (0016 CRLF, all others LF), whatever `core.autocrlf` says.
Never edit a migration that has been applied anywhere: add a new one.

## Rebuilding the staging database

Staging can be thrown away and rebuilt at any time:

1. In Supabase, reset the project (or create a new free one and update the `STAGING_DATABASE_URL` secret).
2. `deploy/migrate.sh staging --apply`
3. In the Supabase SQL editor, run once: `GRANT app_api, app_outbox, app_vendor TO postgres WITH INHERIT FALSE, SET TRUE;`
   (without it every request fails with "permission denied to set role").
4. Redeploy the staging API (`deploy/deploy.sh staging api`) so it reconnects.
5. Create a vendor account (`cargo run -p api --bin vendor_user` with staging's `DATABASE_URL`, `JWT_SECRET` and
   `TOTP_ENCRYPTION_KEY`), then a demo organisation from the staging vendor console. `python -P deploy/seed_staging.py`
   does all of step 5 (organisation DEMO).
6. Optional: `python -P deploy/seed_punch_cases.py` adds organisation PUNCH, one employee per punch case (missed
   punch, more punches than breaks, long break, …) punched yesterday, to check the daily review's Punch review tab.

A free Supabase project pauses after about a week unused: restore it from the Supabase dashboard.

## Daily backups in Cloud Storage

Every night at 03:00 IST the scheduler job `payroll-backup` calls `/internal/jobs/backup` (api `backups.rs`). From
one snapshot it writes to `gs://payroll-516415-backups` (staging: `gs://payroll-516415-backups-staging`):

- `full/<date>.zip`: every table plus the migration history, in the same layout as `deploy/backup.py` (restore below).
- `orgs/<org id>/<date>.zip`: one organisation's rows, without sign-in secrets, sessions, device tokens or request
  keys. Its Org Admins download it from Settings → Data backups (permission `org.backup.download`, audited).

The bucket deletes objects 14 days old (lifecycle rule; soft delete is off), so it holds the last 14 days. The app's
service account can add and read objects but not replace or delete them: a second run on the same day keeps that
day's files. To download a full copy: `gcloud storage cp gs://payroll-516415-backups/full/<date>.zip .`
To run it now: `gcloud scheduler jobs run payroll-backup --project payroll-516415 --location asia-south1`
(staging: POST `/internal/jobs/backup` on the staging API with the `STAGING_JOBS_TOKEN` bearer).

## Report exports

Export files go to `gs://payroll-516415-exports` (staging `-exports-staging`), deleted after a day by the bucket's
lifecycle rule. The same export by the same person within that day gets the saved file back (no rebuild). One
export is built at a time; others wait in the background queue. Report queries stop after 2 minutes
(`statement_timeout`) with "Report took too long". Without EXPORT_BUCKET (local dev) files go to FILE_DIR.

## Restoring production from a backup

A full zip from the bucket, unzipped, or `db-backup/prod-<date-time>/` from `backup.py` holds one CSV per table and `manifest.json` with the migration version and the
order to load the tables in. To restore into an empty database: run the migrations up to that version, then, in
one transaction, disable the guard triggers (`reject_change`), `COPY ... FROM` each CSV in the manifest's order,
and re-enable the triggers before committing.
