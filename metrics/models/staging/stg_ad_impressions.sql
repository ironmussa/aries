select
    app_id, coalesce(app_version, '(unknown)') as app_version, install_id, event_date,
    {{ json_str('properties', 'format') }} as format,
    {{ json_str('properties', 'placement') }} as placement,
    {{ json_str('properties', 'network') }} as network,
    {{ json_num('properties', 'revenue') }} as revenue,
    {{ json_str('properties', 'revenue_currency') }} as revenue_currency
from {{ ref('stg_events') }}
where event_name = 'ad_impression'
