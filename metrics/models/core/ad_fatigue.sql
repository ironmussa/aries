-- For each k, players with at least k rewarded or interstitial impressions on a day, and the
-- share of them with no session_start on the next UTC day. Only for days whose next day ended.
with per_player as (
    select app_id, install_id, event_date, app_version, count(*) as impressions
    from {{ ref('stg_ad_impressions') }}
    where format in ('rewarded', 'interstitial')
    group by app_id, install_id, event_date, app_version
),
expanded as (
    select p.app_id, p.install_id, p.event_date, p.app_version, n.n as k, {{ add_days('p.event_date', 1) }} as next_date
    from per_player p
    cross join {{ ref('numbers') }} n
    where n.n <= p.impressions
),
returned as (
    select distinct app_id, install_id, event_date, 1 as hit
    from {{ ref('stg_session_starts') }}
),
joined as (
    select e.app_id, e.event_date, e.app_version, e.k, e.next_date, 1 - coalesce(r.hit, 0) as churned
    from expanded e
    left join returned r on r.app_id = e.app_id and r.install_id = e.install_id and r.event_date = e.next_date
)
select
    app_id,
    event_date as activity_date,
    app_version,
    k,
    count(*) as players,
    sum(churned) as churned_players,
    sum(churned) / count(*) as next_day_churn,
    {{ refreshed_at() }} as refreshed_at
from joined
where next_date < {{ as_of_date() }}
group by app_id, event_date, app_version, k
