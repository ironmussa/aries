-- Ad requests that showed nothing, or closed without a reward, per placement, format, reason,
-- error code and UTC day: events named by game_config.ad_failure_event, with placement, format
-- (or ad_format), failure_reason and an optional numeric error_code (the ad network's). Explains
-- the gap between accepted offers and displays in ad_placement_funnel_daily: no fill, an ad still
-- loading, an SDK not initialized, or a display that failed. A load failure can repeat across taps,
-- so failures can exceed the players who hit them.
with config as (
    select app_id, ad_failure_event
    from {{ ref('game_config') }}
    where coalesce(ad_failure_event, '') <> ''
),
failures as (
    select
        e.app_id as app_id, e.event_date as event_date, coalesce(e.app_version, '(unknown)') as app_version, e.install_id as install_id,
        {{ json_str('e.properties', 'placement') }} as placement,
        lower(coalesce({{ json_str('e.properties', 'format') }}, {{ json_str('e.properties', 'ad_format') }}, 'rewarded')) as format,
        coalesce({{ json_str('e.properties', 'failure_reason') }}, 'unknown') as failure_reason,
        {{ json_prop_str('e.properties', "'error_code'") }} as error_code
    from {{ ref('stg_events') }} e
    join config c on c.app_id = e.app_id and c.ad_failure_event = e.event_name
)
select
    f.app_id as app_id,
    f.event_date as activity_date,
    f.app_version as app_version,
    f.placement as placement,
    coalesce(c.display_name, f.placement) as placement_name,
    f.format as format,
    f.failure_reason as failure_reason,
    f.error_code as error_code,
    count(*) as failures,
    count(distinct f.install_id) as players,
    {{ refreshed_at() }} as refreshed_at
from failures f
left join {{ ref('catalog') }} c on c.app_id = f.app_id and c.kind = 'placement' and c.code = f.placement
group by f.app_id, f.event_date, f.app_version, f.placement, c.display_name, f.format, f.failure_reason, f.error_code
