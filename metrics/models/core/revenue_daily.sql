-- Purchase revenue in USD counts validation 'server' and 'local' and excludes 'none'; the
-- *_server columns count server-validated purchases only.
-- ARPDAU = (ad revenue + purchase revenue) / DAU. Payer conversion = paying installs / DAU.
with purchases as (
    select
        app_id, event_date, app_version,
        sum(case when validation in ('server', 'local') then price_usd else 0 end) as purchase_revenue,
        sum(case when validation = 'server' then price_usd else 0 end) as purchase_revenue_server,
        count(distinct case when validation in ('server', 'local') then install_id end) as payers,
        count(distinct case when validation = 'server' then install_id end) as payers_server
    from {{ ref('stg_purchases') }}
    group by app_id, event_date, app_version
),
ads as (
    select app_id, event_date, app_version, sum(coalesce(revenue, 0)) as ad_revenue
    from {{ ref('stg_ad_impressions') }}
    group by app_id, event_date, app_version
)
select
    d.app_id as app_id,
    d.activity_date as activity_date,
    d.app_version as app_version,
    d.dau as dau,
    coalesce(a.ad_revenue, 0) as ad_revenue,
    coalesce(p.purchase_revenue, 0) as purchase_revenue,
    coalesce(p.purchase_revenue_server, 0) as purchase_revenue_server,
    {{ safe_div('coalesce(a.ad_revenue, 0) + coalesce(p.purchase_revenue, 0)', 'd.dau') }} as arpdau,
    {{ safe_div('coalesce(a.ad_revenue, 0) + coalesce(p.purchase_revenue_server, 0)', 'd.dau') }} as arpdau_server,
    coalesce(p.payers, 0) as payers,
    {{ safe_div('coalesce(p.payers, 0)', 'd.dau') }} as payer_conversion,
    coalesce(p.payers_server, 0) as payers_server,
    {{ safe_div('coalesce(p.payers_server, 0)', 'd.dau') }} as payer_conversion_server,
    {{ refreshed_at() }} as refreshed_at
from {{ ref('daily_active_users') }} d
left join ads a on a.app_id = d.app_id and a.event_date = d.activity_date and a.app_version = d.app_version
left join purchases p on p.app_id = d.app_id and p.event_date = d.activity_date and p.app_version = d.app_version
