-- One row per install. Dated by its first_open session_start; installs whose first-open
-- event was lost are dated by their earliest event and flagged as inferred.
with per_install as (
    select
        app_id,
        install_id,
        min(case when event_name = 'session_start' and {{ json_bool('properties', 'first_open') }} then event_date end) as first_open_date,
        min(event_date) as first_event_date
    from {{ ref('stg_events') }}
    where event_date is not null
    group by app_id, install_id
)
select
    app_id,
    install_id,
    coalesce(first_open_date, first_event_date) as install_date,
    first_open_date is null as inferred,
    {{ refreshed_at() }} as refreshed_at
from per_install
