-- Every validated non-USD purchase has an exchange rate for its day.
{{ config(severity='warn') }}
select transaction_ref, currency, event_date
from {{ ref('stg_purchases') }}
where validation in ('server', 'local') and price_usd is null
