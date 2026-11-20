select
    app_id, install_id, event_date,
    {{ json_str('properties', 'item_id') }} as item_id,
    {{ json_str('properties', 'item_type') }} as item_type,
    {{ json_str('properties', 'direction') }} as direction,
    {{ json_num('properties', 'quantity') }} as quantity,
    {{ json_str('properties', 'reason') }} as reason
from {{ ref('stg_events') }}
where event_name = 'item_change'
