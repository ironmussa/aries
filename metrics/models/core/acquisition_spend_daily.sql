-- Paid acquisition per day, network, campaign and creative: spend (USD), impressions, clicks and
-- the installs the network reports, next to what Aries attributed to the same network, campaign
-- and creative (names compared lower-cased): attributed installs and their D7/D30 revenue.
-- CPI (network) = spend / network installs. IPM = 1000 * network installs / impressions.
-- ROAS Dn = attributed revenue through day n / spend, once day n has ended. Rows whose names do
-- not match any attribution keep their spend with no attributed installs.
with spend as (
    select app_id, spend_date, network, campaign, creative,
           sum(spend_usd) as total_spend, sum(impressions) as total_impressions, sum(clicks) as total_clicks,
           sum(network_installs) as total_network_installs
    from {{ ref('stg_ad_spend') }}
    group by app_id, spend_date, network, campaign, creative
),
cohorts as (
    select app_id, cohort_date, lower(network) as match_network, lower(campaign) as match_campaign, lower(creative) as match_creative,
           sum(installs) as attributed_installs,
           sum(revenue_d7) as cohort_revenue_d7, sum(revenue_d30) as cohort_revenue_d30
    from {{ ref('acquisition_cohorts') }}
    group by app_id, cohort_date, lower(network), lower(campaign), lower(creative)
)
select
    s.app_id as app_id,
    s.spend_date as spend_date,
    s.network as network,
    s.campaign as campaign,
    s.creative as creative,
    s.total_spend as spend_usd,
    s.total_impressions as impressions,
    s.total_clicks as clicks,
    s.total_network_installs as network_installs,
    coalesce(c.attributed_installs, 0) as attributed_installs,
    case when {{ add_days('s.spend_date', 7) }} < {{ as_of_date() }} then coalesce(c.cohort_revenue_d7, 0) end as revenue_d7,
    case when {{ add_days('s.spend_date', 30) }} < {{ as_of_date() }} then coalesce(c.cohort_revenue_d30, 0) end as revenue_d30,
    {{ refreshed_at() }} as refreshed_at
from spend s
left join cohorts c
    on c.app_id = s.app_id and c.cohort_date = s.spend_date and c.match_network = s.network
    and c.match_campaign = s.campaign and c.match_creative = s.creative
