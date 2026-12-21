-- One row per store transaction: revenue is counted once per transaction_ref and app.
-- USD value uses the latest rate of the purchase currency on or before the purchase day (rates
-- are published on working days), or the nearest later one when no earlier rate exists. A
-- currency with no rate at all has no USD value (data-quality test dq_purchase_fx_available).
with purchases as (
    select
        app_id, coalesce(app_version, '(unknown)') as app_version, install_id, event_date, server_ts, client_ts,
        {{ json_str('properties', 'product_id') }} as product_id,
        {{ json_str('properties', 'transaction_ref') }} as transaction_ref,
        {{ json_str('properties', 'validation') }} as validation,
        {{ json_num('properties', 'price_micros') }} / 1000000 as price,
        {{ json_str('properties', 'currency') }} as currency
    from {{ ref('stg_events') }}
    where event_name = 'purchase'
),
ranked as (
    select *, row_number() over (partition by app_id, transaction_ref order by server_ts) as n
    from purchases
),
deduplicated as (
    select app_id, app_version, install_id, event_date, client_ts, product_id, transaction_ref, validation, price, currency
    from ranked
    where n = 1
),
rated as (
    select
        d.app_id as app_id, d.transaction_ref as transaction_ref, fx.usd_rate as usd_rate,
        row_number() over (
            partition by d.app_id, d.transaction_ref
            order by
                case when fx.rate_date <= d.event_date then 0 else 1 end,
                abs({{ days_between('fx.rate_date', 'd.event_date') }})
        ) as nearest
    from deduplicated d
    join {{ ref('exchange_rates') }} fx on fx.currency = d.currency
    where d.currency <> 'USD'
)
select
    d.app_id as app_id, d.app_version as app_version, d.install_id as install_id, d.event_date as event_date, d.client_ts as client_ts, d.product_id as product_id,
    d.transaction_ref as transaction_ref, d.validation as validation, d.price as price, d.currency as currency,
    d.price * (case when d.currency = 'USD' then 1 else r.usd_rate end) as price_usd
from deduplicated d
left join (select app_id, transaction_ref, usd_rate from rated where nearest = 1) r
    on r.app_id = d.app_id and r.transaction_ref = d.transaction_ref
