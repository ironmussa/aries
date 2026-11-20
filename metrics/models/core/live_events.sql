-- Events arriving now: counts per minute for the last 24 hours, read live from the counters
-- ClickHouse updates on every insert (no wait for the metrics refresh). A view, so every query
-- sees the current minute. For monitoring arrival, not metrics: duplicates are not removed.
{{ config(materialized='view', enabled=(target.type == 'clickhouse')) }}
select
    minute,
    app_id,
    app_version,
    event_name,
    sum(events) as events
from {{ source('aries', 'live_event_counts') }}
where minute >= now() - interval 1 day
group by minute, app_id, app_version, event_name
