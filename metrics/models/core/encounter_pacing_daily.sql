-- Attempts per encounter, segment and UTC day of their start. The encounter is the value of the
-- game's game_config.encounter_key in the attempt context, or the whole context when none is set.
-- The segment is the value of game_config.segment_key (for example equipped_count), or '(all)'.
-- attempt_start and attempt_end are joined by attempt_id; a start with no end has an unknown
-- outcome (right-censored, never a quit). Attempts matching game_config.pacing_exclude (for
-- example instant sweeps and resumed rounds) are left out of every measure and counted in
-- excluded_attempts. A first attempt is an install's earliest included attempt at the encounter,
-- counted on the day it started.
with config as (
    select
        app_id,
        nullif(encounter_key, '') as encounter_key,
        nullif(segment_key, '') as segment_key,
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
        s.app_id as app_id, s.install_id as install_id, nullif(s.attempt_id, '') as attempt_id, s.event_date as event_date, s.seq as seq,
        {{ encounter_of('s.properties', 's.context_key', 'c.encounter_key') }} as encounter,
        case when c.segment_key is null then '(all)' else coalesce({{ json_prop_str('s.properties', 'c.segment_key') }}, '(none)') end as segment,
        coalesce(f.excluded, 0) as excluded
    from {{ ref('stg_attempt_starts') }} s
    left join config c on c.app_id = s.app_id
    left join start_flags f on f.app_id = s.app_id and f.install_id = s.install_id and f.seq = s.seq
),
ends as (
    select
        e.app_id as app_id, e.install_id as install_id, nullif(e.attempt_id, '') as attempt_id, e.event_date as event_date, e.seq as seq,
        e.result as result, e.duration_ms as duration_ms, e.completion as completion,
        {{ encounter_of('e.properties', 'e.context_key', 'c.encounter_key') }} as encounter,
        case when c.segment_key is null then '(all)' else coalesce({{ json_prop_str('e.properties', 'c.segment_key') }}, '(none)') end as segment,
        coalesce(f.excluded, 0) as excluded
    from {{ ref('stg_attempt_ends') }} e
    left join config c on c.app_id = e.app_id
    left join end_flags f on f.app_id = e.app_id and f.install_id = e.install_id and f.seq = e.seq
),
attempts as (
    select
        s.app_id as app_id, s.install_id as install_id, s.event_date as event_date, s.seq as seq, s.encounter as encounter, s.segment as segment,
        case when s.excluded = 1 or coalesce(e.excluded, 0) = 1 then 1 else 0 end as excluded,
        coalesce(e.result, 'unknown') as result, e.duration_ms as duration_ms, e.completion as completion
    from starts s
    left join ends e on e.app_id = s.app_id and e.install_id = s.install_id and e.attempt_id = s.attempt_id
    union all
    -- An end whose start was lost still counts, on the day it ended. Ids are never empty here:
    -- an empty attempt_id became NULL, which matches nothing.
    select e.app_id, e.install_id, e.event_date, e.seq, e.encounter, e.segment, e.excluded, e.result, e.duration_ms, e.completion
    from ends e
    left join (select app_id, install_id, attempt_id, 1 as found from starts) s
        on s.app_id = e.app_id and s.install_id = e.install_id and s.attempt_id = e.attempt_id
    where s.found is null
),
ranked as (
    select
        *,
        -- Included attempts rank first, so number 1 is the earliest included attempt.
        row_number() over (partition by app_id, install_id, encounter order by excluded, seq) as attempt_number
    from attempts
)
select
    app_id,
    event_date as activity_date,
    encounter,
    segment,
    sum(1 - excluded) as attempts,
    count(distinct case when excluded = 0 then install_id end) as players,
    sum(case when excluded = 0 and result = 'win' then 1 else 0 end) as wins,
    sum(case when excluded = 0 and result = 'fail' then 1 else 0 end) as fails,
    sum(case when excluded = 0 and result = 'timeout' then 1 else 0 end) as timeouts,
    sum(case when excluded = 0 and result = 'quit' then 1 else 0 end) as quits,
    sum(case when excluded = 0 and result in ('interrupted', 'other') then 1 else 0 end) as other_results,
    sum(case when excluded = 0 and result = 'unknown' then 1 else 0 end) as unknown_outcomes,
    sum(case when excluded = 0 and attempt_number = 1 then 1 else 0 end) as first_attempts,
    sum(case when excluded = 0 and attempt_number = 1 and result = 'win' then 1 else 0 end) as first_attempt_wins,
    {{ median_exact("case when excluded = 0 and result = 'win' then duration_ms / 1000.0 end") }} as median_clear_seconds,
    {{ median_exact("case when excluded = 0 and result = 'timeout' then completion end") }} as median_completion_at_timeout,
    sum(excluded) as excluded_attempts,
    {{ refreshed_at() }} as refreshed_at
from ranked
group by app_id, event_date, encounter, segment
