select
    app_id, install_id, event_date,
    {{ json_str('properties', 'funnel_id') }} as funnel_id,
    CAST({{ json_num('properties', 'step_index') }} AS INTEGER) as step_index,
    {{ json_str('properties', 'step_name') }} as step_name,
    {{ json_str('properties', 'status') }} as status
from {{ ref('stg_events') }}
where event_name = 'onboarding_step'
