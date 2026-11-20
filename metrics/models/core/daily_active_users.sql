-- DAU: distinct installs with at least one event on the UTC day.
select
    app_id,
    event_date as activity_date,
    count(distinct install_id) as dau,
    {{ refreshed_at() }} as refreshed_at
from {{ ref('stg_events') }}
where event_date is not null
group by app_id, event_date
