select
    app_id, install_id, session_id, event_date,
    {{ json_num('properties', 'duration_ms') }} as duration_ms,
    coalesce({{ json_bool('properties', 'recovered') }}, false) as recovered
from {{ ref('stg_events') }}
where event_name = 'session_end'
