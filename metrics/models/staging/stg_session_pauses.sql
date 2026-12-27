-- One row per move to the background. duration_ms is the session's foreground time so far, so a
-- session's pauses are never added up: its largest value is the latest one.
select
    app_id, install_id, session_id, event_date,
    {{ json_num('properties', 'duration_ms') }} as duration_ms
from {{ ref('stg_events') }}
where event_name = 'session_pause'
