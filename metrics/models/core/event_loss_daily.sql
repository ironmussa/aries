-- Event loss: share of missing seq values among those expected. For each install, the gap
-- before each received event (seq minus the previous received seq, minus 1, starting from
-- 0) is attributed to that event's day and app version.
with gaps as (
    select
        app_id, install_id, event_date, app_version, seq,
        seq - {{ lag_value('seq', 0, 'app_id, install_id', 'seq') }} - 1 as missing_before
    from {{ ref('stg_events') }}
    where event_date is not null
)
select
    app_id,
    event_date as activity_date,
    app_version,
    count(*) as received_events,
    sum(missing_before) as missing_events,
    sum(missing_before) / (count(*) + sum(missing_before)) as loss_rate,
    {{ refreshed_at() }} as refreshed_at
from gaps
group by app_id, event_date, app_version
