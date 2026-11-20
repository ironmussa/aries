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

refresh() {
  echo "$(date -u +%FT%TZ) dbt build"
  if ! dbt build --profiles-dir . --target "$ARIES_DBT_TARGET"; then
    echo "dbt build failed"
    return 1
  fi
  if [ -n "${LIGHTDASH_URL:-}" ] && [ -n "${LIGHTDASH_PROJECT_UUID:-}" ]; then
    lightdash_login "$LIGHTDASH_PROJECT_UUID"
    lightdash_env ld deploy --project "$LIGHTDASH_PROJECT_UUID" --profiles-dir . \
      --target "$ARIES_DBT_TARGET" --select path:models/core --non-interactive --assume-yes
  fi
}

case "$MODE" in
  once)
    refresh
    ;;
  loop)
    while true; do
      refresh || true
      sleep "${ARIES_DBT_INTERVAL_SECONDS:-3600}"
    done
    ;;
  setup)
    : "${LIGHTDASH_URL:?set LIGHTDASH_URL}" "${LIGHTDASH_API_KEY:?set LIGHTDASH_API_KEY}"
    dbt build --profiles-dir . --target "$ARIES_DBT_TARGET"
    echo "$(date -u +%FT%TZ) lightdash login"
    lightdash_login
    echo "$(date -u +%FT%TZ) lightdash deploy --create"
    lightdash_env ld deploy --create "${LIGHTDASH_PROJECT_NAME:-Aries metrics}" --profiles-dir . \
      --target "$ARIES_DBT_TARGET" --select path:models/core --non-interactive --assume-yes 2>&1 | tee /tmp/deploy.log
    uuid=$(grep -oE 'projectUuid=[0-9a-f-]+' /tmp/deploy.log | tail -1 | cut -d= -f2)
    [ -n "$uuid" ] || { echo "project was not created"; exit 1; }
    echo "$(date -u +%FT%TZ) lightdash upload"
    ld upload --project "$uuid" --force
    echo "LIGHTDASH_PROJECT_UUID=$uuid"
    ;;
  *)
    exec "$@"
    ;;
esac
