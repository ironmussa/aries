-- One row per attempt: its encounter, segment, result and whether pacing leaves it out. The
-- encounter is the value of the game's game_config.encounter_key in the attempt context, or the
-- whole context when none is set. The segment is the value of game_config.segment_key (for
-- example equipped_count), or '(all)'. segment_key can name two keys separated by ';' (for example
-- power_level;equipped_count): the segment is then both values, 'v1 / v2'. app_version is the
-- version the attempt was played on. attempt_start and attempt_end are joined by attempt_id; a
-- start with no end has an unknown outcome (right-censored, never a quit). Attempts matching
-- game_config.pacing_exclude (for example instant sweeps and resumed rounds) have excluded = 1.
-- context is the attempt's whole context as JSON (the start's; the end's when the start was lost),
-- so any property a game sends can be read without configuring it as a segment.
-- Input of encounter_pacing_daily and encounter_recovery.
with config as (
    select
        app_id,
        nullif(encounter_key, '') as encounter_key,
        nullif({{ split_part("coalesce(segment_key, '')", ';', 1) }}, '') as segment_key,
        nullif({{ split_part("coalesce(segment_key, '')", ';', 2) }}, '') as segment_key_2,
        coalesce(pacing_exclude, '') as pacing_exclude
    from {{ ref('game_config') }}
),
exclusion_pairs as (
    select c.app_id as app_id, {{ split_part('c.pacing_exclude', ';', 'n.n') }} as pair
    from config c
    cross join {{ ref('numbers') }} n
    where n.n <= 10
),
rules as (
    select app_id, {{ split_part('pair', '=', 1) }} as property, {{ split_part('pair', '=', 2) }} as value
    from exclusion_pairs
    where pair <> ''
),
start_flags as (
    select s.app_id as app_id, s.install_id as install_id, s.seq as seq,
           max(case when {{ json_prop_str('s.properties', 'x.property') }} = x.value then 1 else 0 end) as excluded
    from {{ ref('stg_attempt_starts') }} s
    join rules x on x.app_id = s.app_id
    group by s.app_id, s.install_id, s.seq
),
end_flags as (
    select e.app_id as app_id, e.install_id as install_id, e.seq as seq,
           max(case when {{ json_prop_str('e.properties', 'x.property') }} = x.value then 1 else 0 end) as excluded
    from {{ ref('stg_attempt_ends') }} e
    join rules x on x.app_id = e.app_id
    group by e.app_id, e.install_id, e.seq
),
starts as (
    select
        s.app_id as app_id, s.install_id as install_id, nullif(s.attempt_id, '') as attempt_id, s.event_date as event_date, s.client_ts as client_ts, s.seq as seq, s.app_version as app_version,
        {{ encounter_of('s.properties', 's.context_key', 'c.encounter_key') }} as encounter,
        case
            when c.segment_key is null then '(all)'
            when c.segment_key_2 is null then coalesce({{ json_prop_str('s.properties', 'c.segment_key') }}, '(none)')
            else concat(coalesce({{ json_prop_str('s.properties', 'c.segment_key') }}, '(none)'), ' / ', coalesce({{ json_prop_str('s.properties', 'c.segment_key_2') }}, '(none)'))
        end as segment,
        s.context_key as context,
        coalesce(f.excluded, 0) as excluded
    from {{ ref('stg_attempt_starts') }} s
    left join config c on c.app_id = s.app_id
    left join start_flags f on f.app_id = s.app_id and f.install_id = s.install_id and f.seq = s.seq
),
ends as (
    select
        e.app_id as app_id, e.install_id as install_id, nullif(e.attempt_id, '') as attempt_id, e.event_date as event_date, e.client_ts as client_ts, e.seq as seq, e.app_version as app_version,
        e.result as result, e.duration_ms as duration_ms, e.completion as completion,
        {{ encounter_of('e.properties', 'e.context_key', 'c.encounter_key') }} as encounter,
        case
            when c.segment_key is null then '(all)'
            when c.segment_key_2 is null then coalesce({{ json_prop_str('e.properties', 'c.segment_key') }}, '(none)')
            else concat(coalesce({{ json_prop_str('e.properties', 'c.segment_key') }}, '(none)'), ' / ', coalesce({{ json_prop_str('e.properties', 'c.segment_key_2') }}, '(none)'))
        end as segment,
        e.context_key as context,
        coalesce(f.excluded, 0) as excluded
    from {{ ref('stg_attempt_ends') }} e
    left join config c on c.app_id = e.app_id
    left join end_flags f on f.app_id = e.app_id and f.install_id = e.install_id and f.seq = e.seq
),
attempts as (
    select
        s.app_id as app_id, s.install_id as install_id, s.event_date as event_date, s.client_ts as client_ts, s.seq as seq, s.app_version as app_version, s.encounter as encounter, s.segment as segment,
        case when s.excluded = 1 or coalesce(e.excluded, 0) = 1 then 1 else 0 end as excluded,
        coalesce(e.result, 'unknown') as result, e.duration_ms as duration_ms, e.completion as completion, s.context as context
    from starts s
    left join ends e on e.app_id = s.app_id and e.install_id = s.install_id and e.attempt_id = s.attempt_id
    union all
    -- An end whose start was lost still counts, on the day it ended. Ids are never empty here:
    -- an empty attempt_id became NULL, which matches nothing.
    select e.app_id, e.install_id, e.event_date, e.client_ts, e.seq, e.app_version, e.encounter, e.segment, e.excluded, e.result, e.duration_ms, e.completion, e.context
    from ends e
    left join (select app_id, install_id, attempt_id, 1 as found from starts) s
        on s.app_id = e.app_id and s.install_id = e.install_id and s.attempt_id = e.attempt_id
    where s.found is null
)
select app_id, install_id, event_date, client_ts, seq, app_version, encounter, segment, excluded, result, duration_ms, completion, context, {{ refreshed_at() }} as refreshed_at
from attempts
