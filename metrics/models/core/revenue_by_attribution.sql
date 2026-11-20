-- Daily revenue (same definitions as `revenue_daily`) split by the paying or active install's
-- attribution. Summed over attribution, dau, ad_revenue, purchase_revenue and payers equal
-- `revenue_daily`. Ratios are left to the metric definitions (sums of numerators and
-- denominators).
with active as (
    select distinct app_id, install_id, event_date
    from {{ ref('stg_events') }}
    where event_date is not null
),
ads as (
    select app_id, install_id, event_date, sum(coalesce(revenue, 0)) as ad_revenue
    from {{ ref('stg_ad_impressions') }}
    group by app_id, install_id, event_date
),
purchases as (
    select
        app_id, install_id, event_date,
        sum(case when validation in ('server', 'local') then price_usd else 0 end) as purchase_revenue,
        sum(case when validation = 'server' then price_usd else 0 end) as purchase_revenue_server,
        max(case when validation in ('server', 'local') then 1 else 0 end) as is_payer,
        max(case when validation = 'server' then 1 else 0 end) as is_payer_server
    from {{ ref('stg_purchases') }}
    group by app_id, install_id, event_date
)
select
    x.app_id as app_id,
    x.event_date as activity_date,
    i.attribution_source as attribution_source,
    i.network as network,
    i.campaign as campaign,
    count(*) as dau,
    sum(coalesce(a.ad_revenue, 0)) as ad_revenue,
    sum(coalesce(p.purchase_revenue, 0)) as purchase_revenue,
    sum(coalesce(p.purchase_revenue_server, 0)) as purchase_revenue_server,
    sum(coalesce(p.is_payer, 0)) as payers,
    sum(coalesce(p.is_payer_server, 0)) as payers_server,
    {{ refreshed_at() }} as refreshed_at
from active x
join {{ ref('installs') }} i on i.app_id = x.app_id and i.install_id = x.install_id
left join ads a on a.app_id = x.app_id and a.install_id = x.install_id and a.event_date = x.event_date
left join purchases p on p.app_id = x.app_id and p.install_id = x.install_id and p.event_date = x.event_date
group by x.app_id, x.event_date, i.attribution_source, i.network, i.campaign
