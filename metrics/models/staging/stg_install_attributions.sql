-- install_attribution events, one row each, with their normalized fields. Raw referrer and
-- click ids are never read by the metrics layer. The network is normalized (normalize_network:
-- Meta's apps.facebook.com, apps.instagram.com... are 'facebook'); the ids are the network's own,
-- as an MMP reports them or as the collector decrypted them from the Meta Install Referrer.
select
    app_id, install_id, event_id, server_ts, event_date,
    {{ json_str('properties', 'source') }} as source,
    {{ json_str('properties', 'provider') }} as provider,
    {{ normalize_network(json_str('properties', 'network')) }} as network,
    {{ network_app(json_str('properties', 'network')) }} as network_app,
    {{ json_str('properties', 'campaign') }} as campaign,
    {{ json_str('properties', 'campaign_id') }} as campaign_id,
    {{ json_str('properties', 'adgroup') }} as adgroup,
    {{ json_str('properties', 'adgroup_id') }} as adgroup_id,
    {{ json_str('properties', 'creative') }} as creative,
    {{ json_str('properties', 'creative_id') }} as creative_id,
    {{ json_str('properties', 'medium') }} as medium
from {{ ref('stg_events') }}
where event_name = 'install_attribution'
