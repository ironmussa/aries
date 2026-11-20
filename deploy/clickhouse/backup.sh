#!/bin/sh
# Backs up or restores the aries and aries_metrics databases to S3-compatible storage.
#
#   backup.sh backup             writes s3://$BACKUP_BUCKET/<UTC timestamp>/
#   backup.sh restore <name>     restores a backup into an empty ClickHouse
#   backup.sh list               lists the backups ClickHouse knows about
#
# Uses CLICKHOUSE_HOST, CLICKHOUSE_ADMIN_PASSWORD, S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY
# and BACKUP_BUCKET (default "backups"). Runs inside the clickhouse-server image.
set -eu

host="${CLICKHOUSE_HOST:-clickhouse}"
bucket="${BACKUP_BUCKET:-backups}"
q() {
  clickhouse-client --host "$host" --password "$CLICKHOUSE_ADMIN_PASSWORD" --query "$1"
}
target() {
  echo "S3('$S3_ENDPOINT/$bucket/$1/', '$S3_ACCESS_KEY', '$S3_SECRET_KEY')"
}

case "${1:-}" in
  backup)
    name="$(date -u +%Y%m%dT%H%M%SZ)"
    q "BACKUP DATABASE aries, DATABASE aries_metrics TO $(target "$name")"
    echo "backup $name written to $bucket"
    ;;
  restore)
    name="${2:?usage: backup.sh restore <name>}"
    q "RESTORE DATABASE aries, DATABASE aries_metrics FROM $(target "$name")"
    echo "restored $name"
    ;;
  list)
    q "SELECT name, status, start_time, total_size FROM system.backups ORDER BY start_time"
    ;;
  *)
    echo "usage: backup.sh backup | restore <name> | list" >&2
    exit 2
    ;;
esac
