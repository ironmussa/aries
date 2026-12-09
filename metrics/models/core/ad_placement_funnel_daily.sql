-- Ads per placement, format and UTC day: accepted offers (ad_offer with accepted), paid impressions
-- (ad_impression), verified rewards (ad_reward), and what happened in the 60 seconds after each
-- impression, in the same session:
--   exited     the session ended (session_end) within 60 s;
--   stayed     the session went on past 60 s (any later event in it after that);
--   unknown    nothing later was observed in the session (the app may have been killed, or the
--              events lost): never counted as an exit.
-- Post-ad exit rate = exited / (exited + stayed). Offers and rewards carry the game's placement;
-- impressions carry the ad network's, so a game whose names differ needs a catalog mapping
-- before offers, impressions and rewards of one placement line up.
with ad_events as (
    select
        app_id, install_id, session_id, event_date, seq, client_ts, event_name,
        {{ json_str('properties', 'placement') }} as placement,
        coalesce({{ json_str('properties', 'format') }}, 'rewarded') as format,
        {{ json_bool('properties', 'accepted') }} as accepted
    from {{ ref('stg_events') }}
    where event_name in ('ad_offer', 'ad_impression', 'ad_reward')
),
impressions as (
    select app_id, install_id, session_id, event_date, seq, client_ts, placement, format
    from ad_events
    where event_name = 'ad_impression'
),
follow_up as (
    -- For each impression: the earliest session_end after it, and the latest other event in the session.
    select
        i.app_id as app_id, i.install_id as install_id, i.seq as seq,
        min(case when e.event_name = 'session_end' and e.seq > i.seq then {{ epoch_ms('e.client_ts') }} end) as end_ms,
        max(case when e.event_name <> 'session_end' and e.seq > i.seq then {{ epoch_ms('e.client_ts') }} end) as last_ms
    from impressions i
    join {{ ref('stg_events') }} e
        on e.app_id = i.app_id and e.install_id = i.install_id and e.session_id = i.session_id
    group by i.app_id, i.install_id, i.seq
),
classified as (
    select
        i.app_id as app_id, i.event_date as event_date, i.placement as placement, i.format as format, i.install_id as install_id,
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
        app_id, event_date, placement, format,
        count(*) as impressions,
        count(distinct install_id) as viewers,
        sum(case when follow_up = 'exited' then 1 else 0 end) as exited_60s,
        sum(case when follow_up = 'stayed' then 1 else 0 end) as stayed_60s,
        sum(case when follow_up = 'unknown' then 1 else 0 end) as unknown_follow_up
    from classified
    group by app_id, event_date, placement, format
),
offer_days as (
    select
        app_id, event_date, placement, format,
        sum(case when event_name = 'ad_offer' and accepted then 1 else 0 end) as offers_accepted,
        sum(case when event_name = 'ad_reward' then 1 else 0 end) as rewards_verified
    from ad_events
    where event_name in ('ad_offer', 'ad_reward')
    group by app_id, event_date, placement, format
),
keys as (
    select distinct app_id, event_date, placement, format from (
        select app_id, event_date, placement, format from impression_days
        union all
        select app_id, event_date, placement, format from offer_days
    ) k
)
select
    k.app_id as app_id,
    k.event_date as activity_date,
    k.placement as placement,
    coalesce(c.display_name, k.placement) as placement_name,
    k.format as format,
    coalesce(o.offers_accepted, 0) as offers_accepted,
    coalesce(i.impressions, 0) as impressions,
    coalesce(o.rewards_verified, 0) as rewards_verified,
    coalesce(i.viewers, 0) as viewers,
    coalesce(i.exited_60s, 0) as exited_60s,
    coalesce(i.stayed_60s, 0) as stayed_60s,
    coalesce(i.unknown_follow_up, 0) as unknown_follow_up,
    {{ refreshed_at() }} as refreshed_at
from keys k
left join impression_days i on i.app_id = k.app_id and i.event_date = k.event_date and i.placement = k.placement and i.format = k.format
left join offer_days o on o.app_id = k.app_id and o.event_date = k.event_date and o.placement = k.placement and o.format = k.format
left join {{ ref('catalog') }} c on c.app_id = k.app_id and c.kind = 'placement' and c.code = k.placement
