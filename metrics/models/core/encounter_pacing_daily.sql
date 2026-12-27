-- Attempts per encounter, segment and UTC day of their start (encounter_attempts). A start with
-- no end has an unknown outcome (right-censored, never a quit). Attempts matching
-- game_config.pacing_exclude (for example instant sweeps and resumed rounds) are left out of every
-- measure and counted in excluded_attempts. A first attempt is an install's earliest included
-- attempt at the encounter, counted on the day it started. all_first_attempts counts each install's
-- earliest attempt at the encounter, included or not, and excluded_first_attempts those excluded:
-- when most are, the first-attempt clear rate rests on few installs (see dq_first_attempts_excluded).
with ranked as (
    select
        *,
        -- Included attempts rank first, so number 1 is the earliest included attempt.
        row_number() over (partition by app_id, install_id, encounter order by excluded, seq) as attempt_number,
        -- The install's earliest attempt at the encounter, included or not.
        row_number() over (partition by app_id, install_id, encounter order by seq) as try_number
    from {{ ref('encounter_attempts') }}
)
select
    app_id,
    event_date as activity_date,
    app_version,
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
    sum(case when try_number = 1 then 1 else 0 end) as all_first_attempts,
    sum(case when try_number = 1 then excluded else 0 end) as excluded_first_attempts,
    {{ refreshed_at() }} as refreshed_at
from ranked
group by app_id, event_date, app_version, encounter, segment
