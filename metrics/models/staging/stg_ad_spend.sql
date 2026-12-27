-- Ad spend rows with spend in USD: the latest rate of the billing currency on or before the day
-- (or the nearest later one), as for purchases. Names are compared lower-cased downstream, the
-- network normalized as for install attribution (normalize_network). The network's ids are
-- optional: spend is matched to installs by ad id (creative_id) when it has one.
with spend as (
    select
        app_id, spend_date, {{ normalize_network('network') }} as spend_network, lower(campaign) as spend_campaign,
        lower(coalesce(nullif(creative, ''), '(none)')) as spend_creative, nullif(country, '') as spend_country,
        upper(currency) as spend_currency, spend, impressions, clicks, installs,
        nullif(trim(campaign_id), '') as spend_campaign_id, nullif(trim(adgroup_id), '') as spend_adgroup_id,
        nullif(trim(creative_id), '') as spend_creative_id,
        row_number() over (order by app_id, spend_date, network, campaign, creative, country) as row_id
    from {{ ref('ad_spend') }}
),
rated as (
    select
        s.row_id as row_id, fx.usd_rate as usd_rate,
        row_number() over (
            partition by s.row_id
            order by case when fx.rate_date <= s.spend_date then 0 else 1 end,
                     abs({{ days_between('fx.rate_date', 's.spend_date') }})
        ) as nearest
    from spend s
    join {{ ref('exchange_rates') }} fx on fx.currency = s.spend_currency
    where s.spend_currency <> 'USD'
)
select
    s.app_id as app_id, s.spend_date as spend_date, s.spend_network as network, s.spend_campaign as campaign,
    s.spend_creative as creative, s.spend_campaign_id as campaign_id, s.spend_adgroup_id as adgroup_id,
    s.spend_creative_id as creative_id, s.spend_country as country, s.spend_currency as currency,
    s.spend * (case when s.spend_currency = 'USD' then 1 else r.usd_rate end) as spend_usd,
    s.impressions as impressions, s.clicks as clicks, s.installs as network_installs
from spend s
left join (select row_id, usd_rate from rated where nearest = 1) r on r.row_id = s.row_id
