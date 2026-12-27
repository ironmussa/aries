-- Installs with an observed first open, grouped by what their first session looked like: install
-- day, app version, country, device model and OS version (from the first-open session_start, which
-- is sent with or without analytics consent), the install's attribution source and network (from
-- install_attribution through installs; 'unknown' is not organic: nothing was reported), whether analytics consent was granted at that first
-- open or ever, how long the first session lasted, the furthest main journey step reached in it,
-- and whether the install came back on a later day. Separates the reasons an install never reached
-- game ready: a start-up that stalls or is closed within seconds (often on particular devices or
-- countries), a player who plays without analytics consent (no gameplay events can arrive), and a
-- measurement gap. Counts only: no install ids.
with first_open as (
    select app_id, install_id, session_id, event_date, app_version, country, device_model, os_version, consent_analytics
    from (
        select app_id, install_id, session_id, event_date, app_version, country, device_model, os_version, consent_analytics,
               row_number() over (partition by app_id, install_id order by seq) as n
        from {{ ref('stg_events') }}
        where event_name = 'session_start' and {{ json_bool('properties', 'first_open') }}
    ) f
    where n = 1
),
consent as (
    select app_id, install_id, max(case when consent_analytics then 1 else 0 end) as ever_consented
    from {{ ref('stg_events') }}
    group by app_id, install_id
),
first_seconds as (
    select app_id, install_id, sum(seconds) as seconds
    from {{ ref('playtime_sessions') }}
    where first_session = 1
    group by app_id, install_id
),
returned as (
    select app_id, install_id, max(case when day_n >= 1 then 1 else 0 end) as returned
    from {{ ref('playtime_sessions') }}
    group by app_id, install_id
),
furthest as (
    select app_id, install_id, max(step_index) as furthest_step
    from {{ ref('journey_progress') }}
    where not follow_on
    group by app_id, install_id
),
per_install as (
    select
        f.app_id as app_id,
        f.event_date as install_date,
        coalesce(f.app_version, '(unknown)') as app_version,
        coalesce(nullif(f.country, ''), '(unknown)') as country,
        coalesce(nullif(f.device_model, ''), '(unknown)') as device_model,
        coalesce(nullif(f.os_version, ''), '(unknown)') as os_version,
        coalesce(i.attribution_source, 'unknown') as attribution_source,
        coalesce(i.network, '(none)') as network,
        coalesce(f.consent_analytics, false) as consent_at_open,
        coalesce(c.ever_consented, 0) = 1 as ever_consented,
        case
            when s.seconds is null then 'unknown'
            when s.seconds < 20 then '1 under 20 s'
            when s.seconds < 60 then '2 20-60 s'
            when s.seconds < 300 then '3 1-5 min'
            else '4 5 min or more'
        end as first_session_length,
        j.furthest_step as furthest_step,
        coalesce(r.returned, 0) = 1 as returned
    from first_open f
    left join {{ ref('installs') }} i on i.app_id = f.app_id and i.install_id = f.install_id
    left join consent c on c.app_id = f.app_id and c.install_id = f.install_id
    left join first_seconds s on s.app_id = f.app_id and s.install_id = f.install_id
    left join returned r on r.app_id = f.app_id and r.install_id = f.install_id
    left join furthest j on j.app_id = f.app_id and j.install_id = f.install_id
)
select
    app_id, install_date, app_version, country, device_model, os_version, attribution_source, network, consent_at_open, ever_consented,
    first_session_length, furthest_step, returned,
    count(*) as installs,
    {{ refreshed_at() }} as refreshed_at
from per_install
group by app_id, install_date, app_version, country, device_model, os_version, attribution_source, network, consent_at_open, ever_consented,
         first_session_length, furthest_step, returned
