#!/usr/bin/env bash
# Shows or applies database migrations on staging or production. Run from Git Bash:
#
#   deploy/migrate.sh staging            # status only
#   deploy/migrate.sh staging --apply
#   deploy/migrate.sh prod               # status only
#   deploy/migrate.sh prod --apply       # backs up production first, then asks you to type "prod"
#
# The database address comes from Secret Manager (STAGING_DATABASE_URL / DATABASE_URL), never from backend/.env,
# so the target is always the one you name. Migrations only ever add (new tables, columns, functions): never drop
# or rename something the running app still uses, so the live app keeps working while a migration lands.
set -euo pipefail
ENV="${1:-}"; APPLY="${2:-}"
cd "$(dirname "$0")/.."
case "$ENV" in
  staging) SECRET=STAGING_DATABASE_URL ;;
  prod)    SECRET=DATABASE_URL ;;
  *) echo "usage: deploy/migrate.sh staging|prod [--apply]" >&2; exit 2 ;;
esac
DATABASE_URL="$(gcloud secrets versions access latest --secret "$SECRET" --project payroll-516415)"
export DATABASE_URL

if [ "$APPLY" = --apply ] && [ "$ENV" = prod ]; then
  echo "== Backing up production first"
  python -P deploy/backup.py prod
  read -r -p "Apply pending migrations to PRODUCTION? Type prod to continue: " ok
  [ "$ok" = prod ] || { echo "Stopped."; exit 1; }
fi

# The migrator embeds the files at compile time; touch so a new migration is always picked up.
touch backend/crates/db/src/lib.rs
cd backend
if [ "$APPLY" = --apply ]; then
  cargo run -q -p db --bin migrate -- --expect-db postgres --apply
else
  cargo run -q -p db --bin migrate -- --expect-db postgres
fi
