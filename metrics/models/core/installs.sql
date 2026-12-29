-- One row per install. Dated by its first_open session_start; installs whose first-open
-- event was lost are dated by their earliest event and flagged as inferred. Each install
-- carries its attribution; a late attribution changes these columns, never install_date.
-- app_version is the version of its earliest event (the one it was installed or first seen with).
with first_version as (
    select app_id, install_id, app_version
    from (
        select app_id, install_id, app_version,
               row_number() over (partition by app_id, install_id order by seq, client_ts) as n
        from {{ ref('stg_events') }}
    ) v
    where n = 1
),
per_install as (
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
    coalesce(v.app_version, '(unknown)') as app_version,
    -- Attribution (see install_attribution). 'unknown' is not organic: no provider reported it.
    coalesce(a.attribution_source, 'unknown') as attribution_source,
    coalesce(a.network, '(none)') as network,
    coalesce(a.network_app, '(none)') as network_app,
    coalesce(a.campaign, '(none)') as campaign,
    {{ refreshed_at() }} as refreshed_at
from per_install p
left join {{ ref('install_attribution') }} a on a.app_id = p.app_id and a.install_id = p.install_id
left join first_version v on v.app_id = p.app_id and v.install_id = p.install_id
