-- Realized revenue per install cohort through day n: ad and purchase revenue (USD, same
-- definitions as revenue_daily) from the install day (day 0) to day n after it, by the cohort's
-- installs, / the original cohort size. Payers are unique installs with a purchase in that window.
-- Empty until day n has ended, so recent cohorts are never shown as finished.
with revenue as (
    select app_id, install_id, event_date, sum(coalesce(revenue, 0)) as ad_revenue, 0 as purchase_revenue, 0 as purchase_revenue_server, 0 as is_payer, 0 as is_payer_server
    from {{ ref('stg_ad_impressions') }}
    group by app_id, install_id, event_date
    union all
    select
        app_id, install_id, event_date, 0,
        sum(case when validation in ('server', 'local') then price_usd else 0 end),
        sum(case when validation = 'server' then price_usd else 0 end),
        max(case when validation in ('server', 'local') then 1 else 0 end),
        max(case when validation = 'server' then 1 else 0 end)
    from {{ ref('stg_purchases') }}
    group by app_id, install_id, event_date
),
windows as (
    select i.app_id, i.install_id, i.install_date, i.app_version, d.day_n, {{ add_days('i.install_date', 'd.day_n') }} as target_date
    from {{ ref('installs') }} i
    cross join {{ ref('retention_days') }} d
),
per_install as (
    -- The window is applied in the sums, not in the join, so both engines run an equi-join.
    select
        w.app_id as app_id, w.install_id as install_id, w.install_date as install_date, w.app_version as app_version, w.day_n as day_n, w.target_date as target_date,
        sum(case when r.event_date <= w.target_date then r.ad_revenue else 0 end) as window_ad_revenue,
        sum(case when r.event_date <= w.target_date then r.purchase_revenue else 0 end) as window_purchase_revenue,
        sum(case when r.event_date <= w.target_date then r.purchase_revenue_server else 0 end) as window_purchase_revenue_server,
        max(case when r.event_date <= w.target_date then r.is_payer else 0 end) as window_is_payer,
        max(case when r.event_date <= w.target_date then r.is_payer_server else 0 end) as window_is_payer_server
    from windows w
    left join revenue r on r.app_id = w.app_id and r.install_id = w.install_id
    group by w.app_id, w.install_id, w.install_date, w.app_version, w.day_n, w.target_date
)
select
    app_id,
    install_date as cohort_date,
    app_version,
    day_n,
    count(*) as cohort_size,
    case when max(target_date) < {{ as_of_date() }} then sum(window_ad_revenue) end as ad_revenue,
    case when max(target_date) < {{ as_of_date() }} then sum(window_purchase_revenue) end as purchase_revenue,
    case when max(target_date) < {{ as_of_date() }} then sum(window_purchase_revenue_server) end as purchase_revenue_server,
    case when max(target_date) < {{ as_of_date() }} then sum(window_is_payer) end as payers,
    case when max(target_date) < {{ as_of_date() }} then sum(window_is_payer_server) end as payers_server,
    case when max(target_date) < {{ as_of_date() }} then (sum(window_ad_revenue) + sum(window_purchase_revenue)) / count(*) end as revenue_per_install,
    {{ refreshed_at() }} as refreshed_at
from per_install
group by app_id, install_date, app_version, day_n
