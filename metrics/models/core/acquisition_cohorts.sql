-- Install cohorts by acquisition source, network, campaign and creative, with what they became:
-- D1/D7/D30 retained installs (session_start on exactly day n, as in `retention`) and realized
-- D7/D30 revenue (ads plus purchases from day 0 through day n, as in `cohort_revenue`). Every
-- day-n value is empty until day n has ended. Ratios (retention, revenue per install) are left to
-- the metrics, so they stay correct when cohorts are summed. This is the quality side of paid
-- acquisition; spend (CPI, ROAS) needs ad network cost data. campaign_id, adgroup_id and creative_id are the
-- network's ids ('(none)' when the attribution has none), so spend can be matched by ad id.
with base as (
    select
        i.app_id as app_id, i.install_id as install_id, i.install_date as install_date, i.app_version as app_version,
        i.attribution_source as attribution_source, i.network as network, i.network_app as network_app, i.campaign as campaign,
        coalesce(a.creative, '(none)') as creative,
        coalesce(a.campaign_id, '(none)') as campaign_id, coalesce(a.adgroup_id, '(none)') as adgroup_id, coalesce(a.creative_id, '(none)') as creative_id
    from {{ ref('installs') }} i
    left join {{ ref('install_attribution') }} a on a.app_id = i.app_id and a.install_id = i.install_id
),
sessions as (
    select distinct app_id, install_id, event_date from {{ ref('stg_session_starts') }}
),
returned as (
    select
        b.app_id as app_id, b.install_id as install_id,
        max(case when s.event_date = {{ add_days('b.install_date', 1) }} then 1 else 0 end) as d1,
        max(case when s.event_date = {{ add_days('b.install_date', 7) }} then 1 else 0 end) as d7,
        max(case when s.event_date = {{ add_days('b.install_date', 30) }} then 1 else 0 end) as d30
    from base b
    left join sessions s on s.app_id = b.app_id and s.install_id = b.install_id
    group by b.app_id, b.install_id
),
revenue as (
    select app_id, install_id, event_date, sum(coalesce(revenue, 0)) as amount
    from {{ ref('stg_ad_impressions') }}
    group by app_id, install_id, event_date
    union all
    select app_id, install_id, event_date, sum(case when validation in ('server', 'local') then price_usd else 0 end)
    from {{ ref('stg_purchases') }}
    group by app_id, install_id, event_date
),
earned as (
    select
        b.app_id as app_id, b.install_id as install_id,
        sum(case when r.event_date <= {{ add_days('b.install_date', 7) }} then r.amount else 0 end) as revenue_7,
        sum(case when r.event_date <= {{ add_days('b.install_date', 30) }} then r.amount else 0 end) as revenue_30
    from base b
    left join revenue r on r.app_id = b.app_id and r.install_id = b.install_id
    group by b.app_id, b.install_id
)
select
    b.app_id as app_id,
    b.install_date as cohort_date,
    b.app_version as app_version,
    b.attribution_source as attribution_source,
    b.network as network,
    b.network_app as network_app,
    b.campaign as campaign,
    b.creative as creative,
    b.campaign_id as campaign_id,
    b.adgroup_id as adgroup_id,
    b.creative_id as creative_id,
    count(*) as installs,
    case when {{ add_days('b.install_date', 1) }} < {{ as_of_date() }} then sum(r.d1) end as retained_d1,
    case when {{ add_days('b.install_date', 7) }} < {{ as_of_date() }} then sum(r.d7) end as retained_d7,
    case when {{ add_days('b.install_date', 30) }} < {{ as_of_date() }} then sum(r.d30) end as retained_d30,
    case when {{ add_days('b.install_date', 7) }} < {{ as_of_date() }} then sum(coalesce(e.revenue_7, 0)) end as revenue_d7,
    case when {{ add_days('b.install_date', 30) }} < {{ as_of_date() }} then sum(coalesce(e.revenue_30, 0)) end as revenue_d30,
    {{ refreshed_at() }} as refreshed_at
from base b
join returned r on r.app_id = b.app_id and r.install_id = b.install_id
join earned e on e.app_id = b.app_id and e.install_id = b.install_id
group by b.app_id, b.install_date, b.app_version, b.attribution_source, b.network, b.network_app, b.campaign, b.creative, b.campaign_id, b.adgroup_id, b.creative_id
