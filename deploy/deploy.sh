#!/usr/bin/env bash
# Builds and deploys the API and/or web to staging or production. Run from Git Bash:
#
#   deploy/deploy.sh staging api|web|all     # what is on disk now, committed or not
#   deploy/deploy.sh prod    api|web|all     # main only, clean tree; checks the new revision before switching
#
# Production: the new revision starts with no traffic under a private address, is checked (/health/ready for
# the API, /login for the web), and only then gets all traffic. The previous revision is printed for rollback.
# Database changes are separate: deploy/migrate.sh (back up and migrate BEFORE deploying an API that needs them).
set -euo pipefail

ENV="${1:-}"; WHAT="${2:-all}"
PROJECT=payroll-516415
REGION=asia-south1
REPO="asia-south1-docker.pkg.dev/$PROJECT/payroll"
cd "$(dirname "$0")/.."

case "$ENV" in
  staging) API=payroll-api-staging; WEB=payroll-web-staging ;;
  prod)    API=payroll-api;         WEB=payroll-web ;;
  *) echo "usage: deploy/deploy.sh staging|prod api|web|all" >&2; exit 2 ;;
esac
case "$WHAT" in api|web|all) ;; *) echo "what: api, web or all" >&2; exit 2 ;; esac

TAG="$(git rev-parse --short HEAD)"
if [ "$ENV" = prod ]; then
  [ "$(git rev-parse --abbrev-ref HEAD)" = main ] || { echo "Production deploys come from main." >&2; exit 1; }
  # Tracked files only: untracked notes and data never go into a build's commit tag.
  git diff --quiet && git diff --cached --quiet || { echo "Commit first: production builds must match a commit." >&2; exit 1; }
else
  # Staging builds the working folder as it is; mark images built from uncommitted changes.
  git diff --quiet && git diff --cached --quiet || TAG="$TAG-wip-$(date +%H%M%S)"
fi

gc() { gcloud "$@" --project "$PROJECT" --region "$REGION"; }
url_of() { gc run services describe "$1" --format='value(status.url)' 2>/dev/null || true; }
serving() { gc run services describe "$1" --format='value(status.traffic[0].revisionName)'; }

# Prints the tagged (no-traffic) URL of a revision tag.
tag_url() { gc run services describe "$1" --format=json | python -P -c "
import json,sys; t=[x for x in json.load(sys.stdin)['status'].get('traffic',[]) if x.get('tag')==sys.argv[1]]; print(t[0]['url'] if t else '')" "$2"; }

# Production: deploy with no traffic, check, then switch.
release() { # service image check-path [extra deploy flags...]
  local svc="$1" image="$2" path="$3" before tag url code
  shift 3
  before="$(serving "$svc")"
  tag="c-$TAG"
  gc run deploy "$svc" --image "$image" --no-traffic --tag "$tag" "$@" --quiet
  url="$(tag_url "$svc" "$tag")"
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 60 "$url$path" || true)"
  if [ "$code" != 200 ]; then
    echo "Check failed: $url$path answered $code. Traffic stays on $before." >&2
    gc run services update-traffic "$svc" --remove-tags "$tag" --quiet || true
    exit 1
  fi
  gc run services update-traffic "$svc" --to-latest --quiet
  gc run services update-traffic "$svc" --remove-tags "$tag" --quiet
  echo "$svc: now on $(serving "$svc"). Roll back with:"
  echo "  gcloud run services update-traffic $svc --to-revisions $before=100 --project $PROJECT --region $REGION"
}

# Starts a Cloud Build without waiting on it; prints the build id.
submit() { gcloud builds submit "$@" --project "$PROJECT" --region "$REGION" --async --format='value(id)'; }

# Waits for builds, asking every 15 seconds (asking every second gets rate-limited when two builds run at once).
wait_builds() { # id...
  local id st
  for id in "$@"; do
    while :; do
      st="$(gc builds describe "$id" --format='value(status)' 2>/dev/null || echo UNKNOWN)"
      case "$st" in
        SUCCESS) echo "   build $id done ($(gc builds describe "$id" --format='value(timing.BUILD.endTime)' 2>/dev/null | cut -c12-19) UTC)"; break ;;
        FAILURE|TIMEOUT|CANCELLED|INTERNAL_ERROR|EXPIRED)
          echo "Build $id ended $st. Log: https://console.cloud.google.com/cloud-build/builds;region=$REGION/$id?project=$PROJECT" >&2
          gc builds log "$id" 2>/dev/null | tail -30 >&2 || true
          exit 1 ;;
        *) sleep 15 ;;
      esac
    done
  done
}

# Both images build at once with cached layers. (8-CPU build machines are not in the project's quota for this region.)
API_IMG="$REPO/api:$TAG"
WEB_IMG="$REPO/web:$TAG"; [ "$ENV" = staging ] && WEB_IMG="$REPO/web:staging-$TAG"
BUILDS=()
if [ "$WHAT" = api ] || [ "$WHAT" = all ]; then
  echo "== Building API $API_IMG"
  BUILDS+=("$(submit backend --config backend/cloudbuild.yaml --substitutions "_IMAGE=$API_IMG,_CACHE=$REPO/api:buildcache")")
fi
if [ "$WHAT" = web ] || [ "$WHAT" = all ]; then
  API_URL="$(url_of "$API")"
  [ -n "$API_URL" ] || { echo "Deploy the $ENV API first: the web needs its address." >&2; exit 1; }
  echo "== Building web $WEB_IMG for $API_URL"
  BUILDS+=("$(submit web --config web/cloudbuild.yaml --substitutions "_API_URL=$API_URL,_IMAGE=$WEB_IMG,_CACHE=$REPO/web:buildcache")")
fi
for b in "${BUILDS[@]}"; do [ -n "$b" ] || { echo "A build could not be started." >&2; exit 1; }; done
wait_builds "${BUILDS[@]}"

if [ "$WHAT" = api ] || [ "$WHAT" = all ]; then
  IMG="$API_IMG"
  if [ "$ENV" = prod ]; then
    # Daily backups (kept 14 days) and report exports (kept 1 day) go to these buckets; see deploy/README.md.
    release "$API" "$IMG" /health/ready --update-env-vars BACKUP_BUCKET=payroll-516415-backups,EXPORT_BUCKET=payroll-516415-exports
  else
    # Staging: its own database and secrets. Firebase sign-in links are on (since 22 December 2026, to test admin
    # invitations, US-VC-03): Firebase emails only addresses typed into staging; no mail service is set.
    # Background jobs run in-process while an instance is up (no Cloud Scheduler jobs for staging).
    WEB_URL="$(url_of "$WEB")"; WEB_URL="${WEB_URL:-https://$WEB-30571728972.$REGION.run.app}"
    gc run deploy "$API" --image "$IMG" --allow-unauthenticated --max-instances 1 --timeout 3600 --memory 512Mi \
      --cpu-boost --set-env-vars "RUST_LOG=info,APP_BASE_URL=$WEB_URL,OUTBOX_POLL_SECS=60,BACKUP_BUCKET=payroll-516415-backups-staging,EXPORT_BUCKET=payroll-516415-exports-staging" \
      --set-secrets "DATABASE_URL=STAGING_DATABASE_URL:latest,JWT_SECRET=STAGING_JWT_SECRET:latest,TOTP_ENCRYPTION_KEY=STAGING_TOTP_ENCRYPTION_KEY:latest,JOBS_TOKEN=STAGING_JOBS_TOKEN:latest,FIREBASE_API_KEY=FIREBASE_API_KEY:latest" \
      --quiet
  fi
fi

if [ "$WHAT" = web ] || [ "$WHAT" = all ]; then
  IMG="$WEB_IMG"
  if [ "$ENV" = prod ]; then
    release "$WEB" "$IMG" /login
  else
    gc run deploy "$WEB" --image "$IMG" --allow-unauthenticated --max-instances 1 --memory 512Mi --cpu-boost --quiet
  fi
fi

echo "== $ENV deployed ($TAG)"
[ "$ENV" = staging ] && echo "Staging: $(url_of "$WEB")"
exit 0
