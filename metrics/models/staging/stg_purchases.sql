-- One row per store transaction: revenue is counted once per transaction_ref and app.
with purchases as (
    select
        app_id, install_id, event_date, server_ts,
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
)
select
    r.app_id, r.install_id, r.event_date, r.product_id, r.transaction_ref, r.validation, r.price, r.currency,
    r.price * (case when r.currency = 'USD' then 1 else fx.usd_rate end) as price_usd
from ranked r
left join {{ ref('exchange_rates') }} fx on fx.currency = r.currency and fx.rate_date = r.event_date
where r.n = 1
