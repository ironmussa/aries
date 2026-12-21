-- Events the collector rejected, per UTC day, app, reason, event name, app version and validation
-- detail (aries.rejected_events, kept 30 days). Says which event a game sends wrong and why, for
-- example a property over its size limit. The raw body is never exposed; the detail is cut to 300
-- characters. A body that is not JSON shows as (unparsable). ClickHouse only.
{{ config(enabled=(target.type == 'clickhouse')) }}
select
    toDate(received_at) as activity_date,
    app_id,
    reason,
    if(isValidJSON(raw), JSONExtractString(raw, 'event_name'), '(unparsable)') as event_name,
    if(isValidJSON(raw), JSONExtractString(raw, 'app', 'app_version'), '') as app_version,
    substring(detail, 1, 300) as detail,
    count() as rejected,
    {{ refreshed_at() }} as refreshed_at
from {{ source('aries', 'rejected_events') }}
group by activity_date, app_id, reason, event_name, app_version, detail
