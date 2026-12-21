select
    app_id, install_id, attempt_id, event_date, client_ts, seq, app_version, properties,
    coalesce({{ json_raw('properties', 'context') }}, '{}') as context_key
from {{ ref('stg_events') }}
where event_name = 'attempt_start'
