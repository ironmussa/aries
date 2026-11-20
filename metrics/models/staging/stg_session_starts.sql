select app_id, install_id, session_id, event_date, server_ts, {{ json_bool('properties', 'first_open') }} as first_open
from {{ ref('stg_events') }}
where event_name = 'session_start'
