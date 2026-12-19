# Running the backend tests

## Unit tests

```powershell
cargo test
```

These need no database.

## Integration tests (`crates/api/tests`)

These tests create organisations, vendor accounts, users and punches **every time they run**, and nothing removes them afterwards. They are marked `#[ignore]` and only run against a separate, throwaway **test database** named in `TEST_DATABASE_URL`. They never read `DATABASE_URL`.

Before it writes anything, `tests/common/mod.rs` refuses to run when:

- `TEST_DATABASE_URL` is not set,
- `TEST_DATABASE_URL` is the same as `DATABASE_URL` (the app's database), or
- the database holds any organisation the tests did not create (any name other than "Test Org" or "Vendor Test Org"). This catches the live database even when it's reached through a different connection string.

> Never point `TEST_DATABASE_URL` at the live database. Before this guard existed, test runs left 347 test orgs and 351 working vendor logins in production. They were purged on 2026-12-19.

### One-time setup of a test database

1. **Create an empty Postgres 17 database.** For example, locally with Docker:

   ```powershell
   docker run -d --name payroll-test-db -e POSTGRES_PASSWORD=test -p 55432:5432 postgres:17
   ```

   A separate Supabase project also works, but never the app's project.

2. **Add it to `backend/.env`.** That file is already git-ignored.

   ```
   TEST_DATABASE_URL=postgres://postgres:test@localhost:55432/postgres
   ```

3. **Apply the migrations to it.** The migrator reads `DATABASE_URL`, so point that at the test database for this one command only:

   ```powershell
   $env:DATABASE_URL = "postgres://postgres:test@localhost:55432/postgres"; cargo run -p db --bin migrate -- --expect-db postgres --apply; Remove-Item Env:DATABASE_URL
   ```

4. **Grant the group roles to the login role.** Migrations do not do this (see DATA_MODEL §3):

   ```sql
   GRANT app_api, app_outbox, app_vendor TO postgres WITH INHERIT FALSE, SET TRUE;
   ```

### Running them

```powershell
cargo test -p api --tests -- --ignored
```

To run a single test:

```powershell
cargo test -p api --test employees audit_rows_are_written -- --ignored --exact
```

The test database fills up over time. To reset it, drop the Docker container and repeat the setup.
