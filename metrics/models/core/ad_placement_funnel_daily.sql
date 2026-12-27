-- Ads per placement, format and UTC day: accepted offers (ad_offer with accepted), paid impressions
-- (ad_impression), verified rewards (ad_reward), and what happened in the 60 seconds after each
-- impression, in the same session:
--   exited     the session ended (session_end) within 60 s;
--   stayed     the session went on past 60 s (any later event in it after that);
--   unknown    nothing later was observed in the session (the app may have been killed, or the
--              events lost): never counted as an exit.
-- session_pause counts as neither: a fullscreen ad can itself send the app to the background, and
-- ignoring it keeps the rates comparable with SDK versions that do not send it.
-- Rewards granted: events named by game_config.ad_grant_event (with a placement property) that
-- meet game_config.ad_grant_success (key=value), the game's confirmation that the reward was given.
-- Reward delivery rate = granted / verified.
-- Displays and failures: events named by game_config.ad_show_event (the ad network confirmed the
-- fullscreen ad on screen) and game_config.ad_failure_event (a request that showed nothing, or a
-- close without reward), with placement and format (or ad_format) properties. Displays count ads
-- shown whether or not a paid impression (ad_impression) arrived; ad_failures_daily breaks
-- failures down by reason and error code.
-- Post-ad exit rate = exited / (exited + stayed). Offers and rewards carry the game's placement;
-- impressions carry the ad network's, so a game whose names differ needs a catalog mapping
-- before offers, impressions and rewards of one placement line up.
with ad_events as (
    select
        app_id, coalesce(app_version, '(unknown)') as app_version, install_id, session_id, event_date, seq, client_ts, event_name,
        {{ json_str('properties', 'placement') }} as placement,
        coalesce({{ json_str('properties', 'format') }}, 'rewarded') as format,
        {{ json_bool('properties', 'accepted') }} as accepted
    from {{ ref('stg_events') }}
    where event_name in ('ad_offer', 'ad_impression', 'ad_reward')
),
grant_config as (
    select app_id, ad_grant_event,
           nullif({{ split_part("coalesce(ad_grant_success, '')", '=', 1) }}, '') as success_key,
           {{ split_part("coalesce(ad_grant_success, '')", '=', 2) }} as success_value
    from {{ ref('game_config') }}
    where coalesce(ad_grant_event, '') <> ''
),
diagnostic_config as (
    select app_id, ad_show_event as event_name, 'display' as kind from {{ ref('game_config') }} where coalesce(ad_show_event, '') <> ''
    union all
    select app_id, ad_failure_event as event_name, 'failure' as kind from {{ ref('game_config') }} where coalesce(ad_failure_event, '') <> ''
),
diagnostic_events as (
    select
        e.app_id as app_id, e.event_date as event_date, coalesce(e.app_version, '(unknown)') as app_version,
        {{ json_str('e.properties', 'placement') }} as placement,
        lower(coalesce({{ json_str('e.properties', 'format') }}, {{ json_str('e.properties', 'ad_format') }}, 'rewarded')) as format,
        d.kind as kind
    from {{ ref('stg_events') }} e
    join diagnostic_config d on d.app_id = e.app_id and d.event_name = e.event_name
),
diagnostic_days as (
    select
        app_id, event_date, app_version, placement, format,
        sum(case when kind = 'display' then 1 else 0 end) as displays,
        sum(case when kind = 'failure' then 1 else 0 end) as failures
    from diagnostic_events
    group by app_id, event_date, app_version, placement, format
),
grant_events as (
    select
        e.app_id as app_id, e.event_date as event_date, coalesce(e.app_version, '(unknown)') as app_version,
        {{ json_str('e.properties', 'placement') }} as placement
    from {{ ref('stg_events') }} e
    join grant_config g on g.app_id = e.app_id and g.ad_grant_event = e.event_name
    where g.success_key is null or {{ json_prop_str('e.properties', 'g.success_key') }} = g.success_value
),
grant_days as (
    select
        app_id, event_date, app_version, placement,
        'rewarded' as format,
        count(*) as rewards_granted
    from grant_events
    group by app_id, event_date, app_version, placement
),
impressions as (
    select app_id, app_version, install_id, session_id, event_date, seq, client_ts, placement, format
    from ad_events
    where event_name = 'ad_impression'
),
follow_up as (
    -- For each impression: the earliest session_end after it, and the latest other event in the session (session_pause aside).
    select
        i.app_id as app_id, i.install_id as install_id, i.seq as seq,
        min(case when e.event_name = 'session_end' and e.seq > i.seq then {{ epoch_ms('e.client_ts') }} end) as end_ms,
        max(case when e.event_name not in ('session_end', 'session_pause') and e.seq > i.seq then {{ epoch_ms('e.client_ts') }} end) as last_ms
    from impressions i
    join {{ ref('stg_events') }} e
        on e.app_id = i.app_id and e.install_id = i.install_id and e.session_id = i.session_id
    group by i.app_id, i.install_id, i.seq
),
classified as (
    select
        i.app_id as app_id, i.event_date as event_date, i.app_version as app_version, i.placement as placement, i.format as format, i.install_id as install_id,
        case
            when f.end_ms is not null and f.end_ms - {{ epoch_ms('i.client_ts') }} <= 60000 then 'exited'
            when greatest(coalesce(f.end_ms, 0), coalesce(f.last_ms, 0)) - {{ epoch_ms('i.client_ts') }} > 60000 then 'stayed'
            else 'unknown'
        end as follow_up
    from impressions i
    left join follow_up f on f.app_id = i.app_id and f.install_id = i.install_id and f.seq = i.seq
),
impression_days as (
    select
        app_id, event_date, app_version, placement, format,
        count(*) as impressions,
        count(distinct install_id) as viewers,
        sum(case when follow_up = 'exited' then 1 else 0 end) as exited_60s,
        sum(case when follow_up = 'stayed' then 1 else 0 end) as stayed_60s,
        sum(case when follow_up = 'unknown' then 1 else 0 end) as unknown_follow_up
    from classified
    group by app_id, event_date, app_version, placement, format
),
offer_days as (
    select
        app_id, event_date, app_version, placement, format,
        sum(case when event_name = 'ad_offer' and accepted then 1 else 0 end) as offers_accepted,
        sum(case when event_name = 'ad_reward' then 1 else 0 end) as rewards_verified
    from ad_events
    where event_name in ('ad_offer', 'ad_reward')
    group by app_id, event_date, app_version, placement, format
),
keys as (
    select distinct app_id, event_date, app_version, placement, format from (
        select app_id, event_date, app_version, placement, format from impression_days
        union all
        select app_id, event_date, app_version, placement, format from offer_days
        union all
        select app_id, event_date, app_version, placement, format from grant_days
        union all
        select app_id, event_date, app_version, placement, format from diagnostic_days
    ) k
)
select
    k.app_id as app_id,
    k.event_date as activity_date,
    k.app_version as app_version,
    k.placement as placement,
    coalesce(c.display_name, k.placement) as placement_name,
    k.format as format,
    coalesce(o.offers_accepted, 0) as offers_accepted,
    coalesce(d.displays, 0) as displays,
    coalesce(d.failures, 0) as failures,
    coalesce(i.impressions, 0) as impressions,
    coalesce(o.rewards_verified, 0) as rewards_verified,
    coalesce(g.rewards_granted, 0) as rewards_granted,
    coalesce(i.viewers, 0) as viewers,
    coalesce(i.exited_60s, 0) as exited_60s,
    coalesce(i.stayed_60s, 0) as stayed_60s,
    coalesce(i.unknown_follow_up, 0) as unknown_follow_up,
    {{ refreshed_at() }} as refreshed_at
from keys k
left join impression_days i on i.app_id = k.app_id and i.event_date = k.event_date and i.app_version = k.app_version and i.placement = k.placement and i.format = k.format
left join offer_days o on o.app_id = k.app_id and o.event_date = k.event_date and o.app_version = k.app_version and o.placement = k.placement and o.format = k.format
left join diagnostic_days d on d.app_id = k.app_id and d.event_date = k.event_date and d.app_version = k.app_version and d.placement = k.placement and d.format = k.format
left join grant_days g on g.app_id = k.app_id and g.event_date = k.event_date and g.app_version = k.app_version and g.placement = k.placement and g.format = k.format
left join {{ ref('catalog') }} c on c.app_id = k.app_id and c.kind = 'placement' and c.code = k.placement
