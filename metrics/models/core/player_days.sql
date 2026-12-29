-- One row per install and UTC day with at least one event (the rows daily_active_users counts),
-- with the install's country, version that day and attribution, so any date range can be counted
-- without counting an install twice. The country is the earliest known one of the install: the
-- first events can arrive without it. The row of the install's first day also carries its D1
-- return (same definition as `retention`), empty until day 1 has ended.
with days as (
    select app_id, install_id, event_date, app_version
    from (
        select app_id, install_id, event_date, app_version,
               row_number() over (partition by app_id, install_id, event_date order by seq desc, client_ts desc) as n
        from {{ ref('stg_events') }}
        where event_date is not null
    ) e
    where n = 1
),
first_country as (
    select app_id, install_id, country
    from (
        select app_id, install_id, country,
               row_number() over (partition by app_id, install_id order by seq, client_ts) as n
        from {{ ref('stg_events') }}
        where coalesce(country, '') <> ''
    ) c
    where n = 1
),
sessions as (
    select distinct app_id, install_id, event_date, 1 as hit
    from {{ ref('stg_session_starts') }}
),
joined as (
    select
        d.app_id as app_id,
        d.install_id as install_id,
        d.event_date as activity_date,
        coalesce(d.app_version, '(unknown)') as app_version,
        coalesce(nullif(c.country, ''), '(unknown)') as country,
        nullif(n.country_iso3, '') as country_iso3,
        coalesce(nullif(n.country_name, ''), '(unknown)') as country_name,
        i.network as network,
        i.network_app as network_app,
        i.install_date = d.event_date as is_new,
        {{ add_days('i.install_date', '1') }} as day_1,
        coalesce(s.hit, 0) as came_back
    from days d
    join {{ ref('installs') }} i on i.app_id = d.app_id and i.install_id = d.install_id
    left join first_country c on c.app_id = d.app_id and c.install_id = d.install_id
    left join {{ ref('countries') }} n on n.country = c.country
    left join sessions s
        on s.app_id = d.app_id and s.install_id = d.install_id and s.event_date = {{ add_days('d.event_date', '1') }}
)
select
    app_id,
    activity_date,
    install_id,
    app_version,
    country,
    country_iso3,
    country_name,
    network,
    network_app,
    is_new,
    case when is_new and day_1 < {{ as_of_date() }} then came_back end as d1_retained,
    {{ refreshed_at() }} as refreshed_at
from joined
