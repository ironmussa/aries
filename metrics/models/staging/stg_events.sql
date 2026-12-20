-- Every stored event once. Duplicate deliveries of the same event_id keep the earliest
-- server_ts, like the ReplacingMergeTree table does after merges.
with ranked as (
    select
        *,
        row_number() over (partition by app_id, install_id, event_id order by server_ts) as delivery
    from {{ source('aries', 'events') }}
)
select
    CAST(event_id AS {{ string_type() }}) as event_id,
    app_id,
    install_id,
    seq,
    event_name,
    client_ts,
    server_ts,
    {{ to_date('server_ts') }} as event_date,
    session_id,
    attempt_id,
    app_version,
    country,
    consent_analytics,
    {{ json_str2('raw', 'device', 'model') }} as device_model,
    {{ json_str2('raw', 'device', 'os_version') }} as os_version,
    properties
from ranked
where delivery = 1
