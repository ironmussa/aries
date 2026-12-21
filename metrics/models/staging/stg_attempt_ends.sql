select
    app_id, install_id, attempt_id, event_date, client_ts, seq, app_version,
    {{ json_str('properties', 'result') }} as result,
    {{ json_num('properties', 'duration_ms') }} as duration_ms,
    {{ json_num('properties', 'completion') }} as completion,
    {{ json_num('properties', 'score') }} as score,
    properties,
    coalesce({{ json_raw('properties', 'context') }}, '{}') as context_key
from {{ ref('stg_events') }}
where event_name = 'attempt_end'
