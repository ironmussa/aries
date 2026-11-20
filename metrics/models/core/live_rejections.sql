-- Events the collector rejected in the last 24 hours, per minute and reason, read live.
{{ config(materialized='view', enabled=(target.type == 'clickhouse')) }}
select
    minute,
    app_id,
    reason,
    sum(rejected) as rejected
from {{ source('aries', 'live_rejection_counts') }}
where minute >= now() - interval 1 day
group by minute, app_id, reason
