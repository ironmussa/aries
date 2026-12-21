-- DAU: distinct installs with at least one event on the UTC day, per app version.
with events as (
    select app_id, event_date, coalesce(app_version, '(unknown)') as app_version, install_id
    from {{ ref('stg_events') }}
    where event_date is not null
)
select
    app_id,
    event_date as activity_date,
    app_version,
    count(distinct install_id) as dau,
    {{ refreshed_at() }} as refreshed_at
from events
group by app_id, event_date, app_version
