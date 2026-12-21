-- Real-money offers (offer_shown): for each offer and UTC day of first view, distinct installs that
-- saw it, and those that bought one of its products (validated purchases) within
-- offer_window_hours of that first view, with that revenue in USD.
-- Conversion = buyers / viewers. It separates low visibility (few viewers) from low appeal (few
-- buyers among viewers).
with views as (
    select
        app_id, coalesce(app_version, '(unknown)') as app_version, install_id, event_date, client_ts,
        {{ json_str('properties', 'offer_id') }} as offer_id,
        {{ json_raw('properties', 'product_ids') }} as product_ids
    from {{ ref('stg_events') }}
    where event_name = 'offer_shown'
),
first_views as (
    -- The first view of an offer by an install on a day, and every product it listed that day.
    select app_id, app_version, install_id, offer_id, event_date, min(client_ts) as first_ts,
           {{ 'groupArray(product_ids)' if target.type == 'clickhouse' else 'list(product_ids)' }} as listed
    from views
    group by app_id, app_version, install_id, offer_id, event_date
),
flat_views as (
    select app_id, app_version, install_id, offer_id, event_date, first_ts,
           {{ "arrayStringConcat(listed, ',')" if target.type == 'clickhouse' else "array_to_string(listed, ',')" }} as product_text
    from first_views
),
bought as (
    select
        v.app_id as app_id, v.app_version as app_version, v.install_id as install_id, v.offer_id as offer_id, v.event_date as event_date,
        max(case when p.client_ts >= v.first_ts
                  and {{ epoch_ms('p.client_ts') }} - {{ epoch_ms('v.first_ts') }} <= {{ var('offer_window_hours') }} * 3600000
                  and {{ contains_text('v.product_text', "concat('\"', p.product_id, '\"')") }}
             then 1 else 0 end) as converted,
        sum(case when p.client_ts >= v.first_ts
                  and {{ epoch_ms('p.client_ts') }} - {{ epoch_ms('v.first_ts') }} <= {{ var('offer_window_hours') }} * 3600000
                  and {{ contains_text('v.product_text', "concat('\"', p.product_id, '\"')") }}
             then coalesce(p.price_usd, 0) else 0 end) as revenue
    from flat_views v
    left join (select * from {{ ref('stg_purchases') }} where validation in ('server', 'local')) p
        on p.app_id = v.app_id and p.install_id = v.install_id
    group by v.app_id, v.app_version, v.install_id, v.offer_id, v.event_date
)
select
    app_id,
    event_date as activity_date,
    app_version,
    offer_id,
    count(*) as viewers,
    sum(converted) as buyers,
    sum(revenue) as revenue_usd,
    sum(converted) / count(*) as conversion,
    {{ refreshed_at() }} as refreshed_at
from bought
group by app_id, event_date, app_version, offer_id
