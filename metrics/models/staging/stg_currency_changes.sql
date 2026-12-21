select
    app_id, coalesce(app_version, '(unknown)') as app_version, install_id, event_date,
    {{ json_str('properties', 'currency_id') }} as currency_id,
    {{ json_str('properties', 'direction') }} as direction,
    {{ json_num('properties', 'amount') }} as amount,
    {{ json_str('properties', 'reason') }} as reason
from {{ ref('stg_events') }}
where event_name = 'currency_change'
