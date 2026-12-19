"""Backs up a database's data: every table in the `app` schema plus the migration history, one CSV per table.

    python -P deploy/backup.py prod        # or staging

Writes db-backup/<env>-<date-time>/ (git-ignored) with <table>.csv files and manifest.json (migration version,
row counts, table order). The connection is read-only. The database address comes from Secret Manager
(DATABASE_URL or STAGING_DATABASE_URL) and is never printed.

Restoring: rebuild the schema with the migrator up to the manifest's migration version, then load the CSVs in the
manifest's order with the delete/change guard triggers disabled (see deploy/README.md). Supabase's own daily
backups are a second copy for production.
"""
import csv, datetime, json, os, subprocess, sys

import psycopg

SECRETS = {"prod": "DATABASE_URL", "staging": "STAGING_DATABASE_URL"}


def main():
    env = sys.argv[1] if len(sys.argv) > 1 else ""
    if env not in SECRETS:
        sys.exit("usage: python -P deploy/backup.py prod|staging")
    url = subprocess.run(
        ["gcloud", "secrets", "versions", "access", "latest", "--secret", SECRETS[env], "--project", "payroll-516415"],
        capture_output=True, text=True, shell=os.name == "nt",
    ).stdout.strip()
    if not url:
        sys.exit(f"Could not read the {SECRETS[env]} secret (gcloud signed in?)")
    root = os.path.join(os.path.dirname(__file__), "..", "db-backup", f"{env}-{datetime.datetime.now():%Y-%m-%d-%H%M}")
    os.makedirs(root, exist_ok=True)
    with psycopg.connect(url, connect_timeout=30, options="-c default_transaction_read_only=on") as c:
        cur = c.cursor()
        # One snapshot for every table, so the files agree with each other.
        cur.execute("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
        cur.execute("SELECT max(version) FROM public._sqlx_migrations")
        version = cur.fetchone()[0]
        # Top-level tables (partitioned parents include their partitions), parents before children by FK.
        cur.execute("""
            WITH t AS (
              SELECT c.oid, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
              WHERE n.nspname = 'app' AND c.relkind IN ('r', 'p') AND NOT c.relispartition)
            SELECT t.relname, coalesce(array_agg(DISTINCT p.relname) FILTER (WHERE p.relname IS NOT NULL AND p.relname <> t.relname), '{}')
            FROM t LEFT JOIN pg_constraint k ON k.conrelid = t.oid AND k.contype = 'f'
                   LEFT JOIN t p ON p.oid = k.confrelid
            GROUP BY t.relname""")
        deps = {name: set(parents) for name, parents in cur.fetchall()}
        order, done = [], set()
        while len(order) < len(deps):
            ready = sorted(n for n in deps if n not in done and deps[n] <= done)
            if not ready:  # a cycle: add the rest as they are
                ready = sorted(n for n in deps if n not in done)
            for n in ready:
                order.append(n); done.add(n)
        counts = {}
        for name in ["public._sqlx_migrations"] + [f"app.{n}" for n in order]:
            path = os.path.join(root, f"{name}.csv")
            rows = 0
            with open(path, "wb") as f, cur.copy(f"COPY (SELECT * FROM {name}) TO STDOUT WITH (FORMAT csv, HEADER)") as cp:
                for chunk in cp:
                    chunk = bytes(chunk)
                    f.write(chunk)
                    rows += chunk.count(b"\n")
            counts[name] = max(rows - 1, 0)  # minus the header; multi-line text makes this approximate
            print(f"  {name}: ~{counts[name]} rows")
        cur.execute("COMMIT")
    with open(os.path.join(root, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump({"env": env, "taken_at": datetime.datetime.now().isoformat(timespec="seconds"),
                   "migration_version": version, "order": ["public._sqlx_migrations"] + [f"app.{n}" for n in order],
                   "approx_rows": counts}, f, indent=2)
    print(f"Backed up {len(counts)} tables at migration {version} to {os.path.abspath(root)}")


if __name__ == "__main__":
    main()
