-- Attempts per encounter and the app version they were played on (encounter_attempts), over all
-- days: to compare a release's difficulty with the previous one (for example a rebalanced level).
-- Same definitions as encounter_pacing_daily: attempts matching game_config.pacing_exclude are left
-- out and counted in excluded_attempts; a first attempt is an install's earliest included attempt
-- at the encounter, whatever version it was on. all_first_attempts and excluded_first_attempts count
-- each install's earliest attempt, included or not, and those excluded.
with ranked as (
    select
        *,
        row_number() over (partition by app_id, install_id, encounter order by excluded, seq) as attempt_number,
        -- The install's earliest attempt at the encounter, included or not.
        row_number() over (partition by app_id, install_id, encounter order by seq) as try_number
    from {{ ref('encounter_attempts') }}
)
select
    app_id,
    app_version,
    encounter,
    sum(1 - excluded) as attempts,
    count(distinct case when excluded = 0 then install_id end) as players,
    sum(case when excluded = 0 and result = 'win' then 1 else 0 end) as wins,
    sum(case when excluded = 0 and result in ('fail', 'timeout') then 1 else 0 end) as losses,
    sum(case when excluded = 0 and result = 'unknown' then 1 else 0 end) as unknown_outcomes,
    sum(case when excluded = 0 and attempt_number = 1 then 1 else 0 end) as first_attempts,
    sum(case when excluded = 0 and attempt_number = 1 and result = 'win' then 1 else 0 end) as first_attempt_wins,
    {{ median_exact("case when excluded = 0 and result = 'win' then duration_ms / 1000.0 end") }} as median_clear_seconds,
    sum(excluded) as excluded_attempts,
    sum(case when try_number = 1 then 1 else 0 end) as all_first_attempts,
    sum(case when try_number = 1 then excluded else 0 end) as excluded_first_attempts,
    min(event_date) as first_date,
    max(event_date) as last_date,
    {{ refreshed_at() }} as refreshed_at
from ranked
group by app_id, app_version, encounter
