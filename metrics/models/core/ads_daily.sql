-- Ad impressions per user: impressions / DAU. Ad revenue: sum of reported impression revenue.
with ads as (
    select app_id, event_date, app_version, count(*) as impressions, sum(coalesce(revenue, 0)) as ad_revenue
    from {{ ref('stg_ad_impressions') }}
    group by app_id, event_date, app_version
)
select
    a.app_id as app_id,
    a.event_date as activity_date,
    a.app_version as app_version,
    a.impressions as impressions,
    d.dau as dau,
    {{ safe_div('a.impressions', 'd.dau') }} as impressions_per_user,
    a.ad_revenue as ad_revenue,
    {{ refreshed_at() }} as refreshed_at
from ads a
join {{ ref('daily_active_users') }} d on d.app_id = a.app_id and d.activity_date = a.event_date and d.app_version = a.app_version
