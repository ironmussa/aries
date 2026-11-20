-- install_attribution events, one row each, with their normalized fields. Raw referrer and
-- click ids are never read by the metrics layer.
select
    app_id, install_id, event_id, server_ts, event_date,
    {{ json_str('properties', 'source') }} as source,
    {{ json_str('properties', 'provider') }} as provider,
    {{ json_str('properties', 'network') }} as network,
    {{ json_str('properties', 'campaign') }} as campaign,
    {{ json_str('properties', 'campaign_id') }} as campaign_id,
    {{ json_str('properties', 'adgroup') }} as adgroup,
    {{ json_str('properties', 'creative') }} as creative,
    {{ json_str('properties', 'medium') }} as medium
from {{ ref('stg_events') }}
where event_name = 'install_attribution'
