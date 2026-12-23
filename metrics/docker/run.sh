#!/bin/sh
# Metrics job entrypoint.
#   loop    refresh every ARIES_DBT_INTERVAL_SECONDS (default 3600) - for docker-compose
#   once    refresh once and exit - for schedulers such as Railway cron
#   setup   create the Lightdash project and upload the starter dashboards (first run only)
# Without an argument the mode comes from ARIES_JOB_MODE (default loop), so a scheduler with a
# fixed start command, such as a Railway cron, can switch from setup to once with a variable.
#
# A refresh runs `dbt build` with the transformer credentials (ARIES_CLICKHOUSE_*), then,
# when LIGHTDASH_URL is set, publishes the metric definitions with the read-only
# credentials (LIGHTDASH_CLICKHOUSE_USER/PASSWORD), which Lightdash uses to query.
#
# Lightdash access, either:
#   LIGHTDASH_API_KEY + LIGHTDASH_PROJECT_UUID   a token and project made by hand (`setup`)
#   LIGHTDASH_ADMIN_EMAIL + LIGHTDASH_ADMIN_PASSWORD
#       no manual step: the job registers that admin on a fresh Lightdash, uses a token that
#       lives for one run, and creates the project LIGHTDASH_PROJECT_NAME with the starter
#       dashboards the first time (used by the Railway template)
set -eu
cd /app
MODE="${1:-${ARIES_JOB_MODE:-loop}}"

# Every Lightdash CLI call is bounded, so a scheduled run can never hang and block the next.
ld() {
  timeout "${LIGHTDASH_TIMEOUT_SECONDS:-600}" lightdash "$@"
}

lightdash_env() {
  ARIES_CLICKHOUSE_USER="$LIGHTDASH_CLICKHOUSE_USER" ARIES_CLICKHOUSE_PASSWORD="$LIGHTDASH_CLICKHOUSE_PASSWORD" "$@"
}

# Selecting the project at login avoids an interactive prompt once projects exist.
lightdash_login() {
  if [ -n "${1:-}" ]; then
    ld login "$LIGHTDASH_URL" --token "$LIGHTDASH_API_KEY" --project "$1" >/dev/null
  else
    ld login "$LIGHTDASH_URL" --token "$LIGHTDASH_API_KEY" >/dev/null
  fi
}

PROJECT_NAME="${LIGHTDASH_PROJECT_NAME:-Aries metrics}"

publish() {
  lightdash_login "$1" || return 1 # callers test the result, which turns off `set -e`
  lightdash_env ld deploy --project "$1" --profiles-dir . \
    --target "$ARIES_DBT_TARGET" --select path:models/core --non-interactive --assume-yes
}

# Creates the Lightdash project with the starter dashboards and prints its uuid last.
create_project() {
  echo "$(date -u +%FT%TZ) lightdash login"
  lightdash_login
  echo "$(date -u +%FT%TZ) lightdash deploy --create"
  lightdash_env ld deploy --create "$PROJECT_NAME" --profiles-dir . \
    --target "$ARIES_DBT_TARGET" --select path:models/core --non-interactive --assume-yes 2>&1 | tee /tmp/deploy.log
  uuid=$(grep -oE 'projectUuid=[0-9a-f-]+' /tmp/deploy.log | tail -1 | cut -d= -f2)
  [ -n "$uuid" ] || { echo "project was not created"; return 1; }
  echo "$(date -u +%FT%TZ) lightdash upload"
  ld upload --project "$uuid" --force
  echo "LIGHTDASH_PROJECT_UUID=$uuid"
}

uses_admin() {
  [ -n "${LIGHTDASH_URL:-}" ] && [ -z "${LIGHTDASH_API_KEY:-}" ] &&
    [ -n "${LIGHTDASH_ADMIN_EMAIL:-}" ] && [ -n "${LIGHTDASH_ADMIN_PASSWORD:-}" ]
}

# On a fresh Lightdash the first account to register becomes the admin, and its URL is public.
# Claim it in the background as soon as it answers, without waiting for (or failing with) dbt.
CLAIM_PID=""
start_claim() {
  if uses_admin; then
    python3 /app/docker/lightdash_admin.py claim &
    CLAIM_PID=$!
  fi
}
finish_claim() {
  if [ -n "$CLAIM_PID" ]; then
    wait "$CLAIM_PID" || echo "could not check or claim the Lightdash admin"
    CLAIM_PID=""
  fi
}

# Publishes with the admin account: a token for this run only, revoked afterwards.
publish_as_admin() {
  finish_claim # never two registrations at once
  creds=$(python3 /app/docker/lightdash_admin.py token) || return 1
  LIGHTDASH_API_KEY="${creds% *}"
  export LIGHTDASH_API_KEY
  status=0
  uuid=$(python3 /app/docker/lightdash_admin.py project "$PROJECT_NAME") || status=1
  if [ "$status" = 0 ]; then
    if [ -n "$uuid" ]; then
      publish "$uuid" || status=1
    else
      create_project || status=1
    fi
  fi
  python3 /app/docker/lightdash_admin.py revoke "${creds#* }" || echo "could not revoke the temporary Lightdash token"
  unset LIGHTDASH_API_KEY
  return "$status"
}

refresh() {
  # A deployment's game catalog (ARIES_CATALOG_FILE or ARIES_CATALOG_CSV), merged into the seed.
  python3 /app/docker/merge_catalog.py /app/seeds/catalog.csv || true
  python3 /app/docker/merge_journey.py /app/seeds/journey_steps.csv || true
  python3 /app/docker/merge_game_config.py /app/seeds/game_config.csv || true
  python3 /app/docker/merge_campaign.py /app/seeds/campaign_steps.csv || true
  # Ad spend from the Meta and Google Ads APIs (ARIES_META_*, ARIES_GOOGLE_ADS_*), then any CSV.
  python3 /app/docker/fetch_ad_spend.py /app/seeds/ad_spend.csv || true
  python3 /app/docker/merge_ad_spend.py /app/seeds/ad_spend.csv || true
  # Daily USD rates: ECB reference rates plus the deployment's own (ARIES_EXCHANGE_RATES_CSV).
  python3 /app/docker/fetch_exchange_rates.py /app/seeds/exchange_rates.csv || true
  # Seeds are small: recreate them every run, so a new seed column (a game_config setting)
  # never meets the table created by an older version.
  echo "$(date -u +%FT%TZ) dbt seed"
  if ! dbt seed --full-refresh --profiles-dir . --target "$ARIES_DBT_TARGET"; then
    echo "dbt seed failed"
    return 1
  fi
  echo "$(date -u +%FT%TZ) dbt build"
  if ! dbt build --profiles-dir . --target "$ARIES_DBT_TARGET"; then
    echo "dbt build failed"
    return 1
  fi
  [ -n "${LIGHTDASH_URL:-}" ] || return 0
  if [ -n "${LIGHTDASH_API_KEY:-}" ] && [ -n "${LIGHTDASH_PROJECT_UUID:-}" ]; then
    publish "$LIGHTDASH_PROJECT_UUID"
  elif uses_admin; then
    publish_as_admin
  fi
}

case "$MODE" in
  once)
    start_claim
    status=0
    refresh || status=$?
    finish_claim # when dbt failed, before the container exits
    exit "$status"
    ;;
  loop)
    # Until the first refresh succeeds (on a fresh deployment the database or Lightdash may
    # still be starting), retry every ARIES_DBT_RETRY_SECONDS instead of waiting a full interval.
    ok=""
    start_claim
    while true; do
      if refresh; then
        ok=1
        sleep "${ARIES_DBT_INTERVAL_SECONDS:-3600}"
      elif [ -z "$ok" ]; then
        sleep "${ARIES_DBT_RETRY_SECONDS:-60}"
      else
        sleep "${ARIES_DBT_INTERVAL_SECONDS:-3600}"
      fi
    done
    ;;
  setup)
    : "${LIGHTDASH_URL:?set LIGHTDASH_URL}" "${LIGHTDASH_API_KEY:?set LIGHTDASH_API_KEY}"
    python3 /app/docker/merge_catalog.py /app/seeds/catalog.csv || true
    python3 /app/docker/merge_journey.py /app/seeds/journey_steps.csv || true
    python3 /app/docker/merge_game_config.py /app/seeds/game_config.csv || true
    python3 /app/docker/merge_campaign.py /app/seeds/campaign_steps.csv || true
    python3 /app/docker/fetch_ad_spend.py /app/seeds/ad_spend.csv || true
    python3 /app/docker/merge_ad_spend.py /app/seeds/ad_spend.csv || true
    python3 /app/docker/fetch_exchange_rates.py /app/seeds/exchange_rates.csv || true
    dbt seed --full-refresh --profiles-dir . --target "$ARIES_DBT_TARGET"
    dbt build --profiles-dir . --target "$ARIES_DBT_TARGET"
    create_project
    ;;
  *)
    exec "$@"
    ;;
esac
