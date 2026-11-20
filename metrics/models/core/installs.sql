-- One row per install. Dated by its first_open session_start; installs whose first-open
-- event was lost are dated by their earliest event and flagged as inferred. Each install
-- carries its attribution; a late attribution changes these columns, never install_date.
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
    p.app_id as app_id,
    p.install_id as install_id,
    coalesce(p.first_open_date, p.first_event_date) as install_date,
    p.first_open_date is null as inferred,
    -- Attribution (see install_attribution). 'unknown' is not organic: no provider reported it.
    coalesce(a.attribution_source, 'unknown') as attribution_source,
    coalesce(a.network, '(none)') as network,
    coalesce(a.campaign, '(none)') as campaign,
    {{ refreshed_at() }} as refreshed_at
from per_install p
left join {{ ref('install_attribution') }} a on a.app_id = p.app_id and a.install_id = p.install_id
