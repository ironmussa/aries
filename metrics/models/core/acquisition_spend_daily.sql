-- Paid acquisition per day, network, campaign and creative: spend (USD), impressions, clicks and
-- the installs the network reports, next to what Aries attributed to it: attributed installs and
-- their D7/D30 revenue. Networks are normalized on both sides (normalize_network).
-- Matching (metrics-layer: spend is matched to installs by ad id): a spend row with an ad id
-- (creative_id, as the Meta API and the decrypted Meta Install Referrer give it) takes the
-- cohorts of that day and network with the same ad id; a spend row without one takes the cohorts
-- with the same campaign and creative names, compared lower-cased, except those whose ad id a
-- spend row of the day already claims, so no install is counted twice.
-- CPI (network) = spend / network installs. IPM = 1000 * network installs / impressions.
-- ROAS Dn = attributed revenue through day n / spend, once day n has ended. Rows that match no
-- attribution keep their spend with no attributed installs.
with spend as (
    select app_id, spend_date, network, campaign, creative, coalesce(creative_id, '') as ad_id,
           max(campaign_id) as spend_campaign_id,
           sum(spend_usd) as total_spend, sum(impressions) as total_impressions, sum(clicks) as total_clicks,
           sum(network_installs) as total_network_installs
    from {{ ref('stg_ad_spend') }}
    group by app_id, spend_date, network, campaign, creative, coalesce(creative_id, '')
),
cohorts as (
    select app_id, cohort_date, network as match_network, lower(campaign) as match_campaign, lower(creative) as match_creative,
           creative_id as match_creative_id,
           sum(installs) as attributed_installs,
           sum(revenue_d7) as cohort_revenue_d7, sum(revenue_d30) as cohort_revenue_d30
    from {{ ref('acquisition_cohorts') }}
    group by app_id, cohort_date, network, lower(campaign), lower(creative), creative_id
),
claimed as (
    select distinct app_id, spend_date, network, ad_id, 1 as is_claimed
    from spend
    where ad_id <> ''
),
matched as (
    select s.app_id as app_id, s.spend_date as spend_date, s.network as network, s.campaign as campaign,
           s.creative as creative, s.ad_id as ad_id,
           c.attributed_installs as attributed_installs, c.cohort_revenue_d7 as cohort_revenue_d7, c.cohort_revenue_d30 as cohort_revenue_d30
    from spend s
    join cohorts c
        on c.app_id = s.app_id and c.cohort_date = s.spend_date and c.match_network = s.network
        and c.match_creative_id = s.ad_id
    where s.ad_id <> ''
    union all
    select s.app_id, s.spend_date, s.network, s.campaign, s.creative, s.ad_id,
           c.attributed_installs, c.cohort_revenue_d7, c.cohort_revenue_d30
    from spend s
    join cohorts c
        on c.app_id = s.app_id and c.cohort_date = s.spend_date and c.match_network = s.network
        and c.match_campaign = s.campaign and c.match_creative = s.creative
    left join claimed k
        on k.app_id = c.app_id and k.spend_date = c.cohort_date and k.network = c.match_network
        and k.ad_id = c.match_creative_id
    where s.ad_id = '' and coalesce(k.is_claimed, 0) = 0
),
attributed as (
    select app_id, spend_date, network, campaign, creative, ad_id,
           sum(attributed_installs) as matched_installs,
           sum(cohort_revenue_d7) as matched_revenue_d7, sum(cohort_revenue_d30) as matched_revenue_d30
    from matched
    group by app_id, spend_date, network, campaign, creative, ad_id
)
select
    s.app_id as app_id,
    s.spend_date as spend_date,
    s.network as network,
    s.campaign as campaign,
    s.creative as creative,
    s.spend_campaign_id as campaign_id,
    nullif(s.ad_id, '') as creative_id,
    s.total_spend as spend_usd,
    s.total_impressions as impressions,
    s.total_clicks as clicks,
    s.total_network_installs as network_installs,
    coalesce(c.matched_installs, 0) as attributed_installs,
    case when {{ add_days('s.spend_date', 7) }} < {{ as_of_date() }} then coalesce(c.matched_revenue_d7, 0) end as revenue_d7,
    case when {{ add_days('s.spend_date', 30) }} < {{ as_of_date() }} then coalesce(c.matched_revenue_d30, 0) end as revenue_d30,
    {{ refreshed_at() }} as refreshed_at
from spend s
left join attributed c
    on c.app_id = s.app_id and c.spend_date = s.spend_date and c.network = s.network
    and c.campaign = s.campaign and c.creative = s.creative and c.ad_id = s.ad_id
