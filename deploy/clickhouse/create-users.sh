#!/bin/sh
# Creates one ClickHouse user per component and grants it the role from the migrations.
set -eu

q() {
  clickhouse-client --host "${CLICKHOUSE_HOST:-clickhouse}" --password "$CLICKHOUSE_ADMIN_PASSWORD" --query "$1"
}

create() {
  user="$1"; password="$2"; role="$3"
  q "CREATE USER IF NOT EXISTS $user IDENTIFIED BY '$password'"
  q "ALTER USER $user IDENTIFIED BY '$password'"
  q "GRANT $role TO $user"
  q "SET DEFAULT ROLE $role TO $user"
  echo "user $user has role $role"
}

create collector "$COLLECTOR_CLICKHOUSE_PASSWORD" aries_writer
create dbt "$DBT_CLICKHOUSE_PASSWORD" aries_transformer
create lightdash "$LIGHTDASH_CLICKHOUSE_PASSWORD" aries_reader
