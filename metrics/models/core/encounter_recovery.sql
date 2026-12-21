-- What players do after failing an encounter (for example a timed challenge): for each encounter
-- and the UTC day of the first failure, installs whose first failure (fail or timeout) came before
-- any win there, how many tried again, how many won afterwards, and how long and how many
-- attempts it took them. Attempts left out of pacing (game_config.pacing_exclude) are ignored.
-- Attempts with an unknown outcome count as tries, never as wins or failures. Minutes to recover
-- go from the start of the first failed attempt to the start of the winning one.
with attempts as (
    select app_id, install_id, encounter, event_date, app_version, client_ts, seq, result
    from {{ ref('encounter_attempts') }}
    where excluded = 0
),
firsts as (
    select
        app_id, install_id, encounter,
        min(case when result in ('fail', 'timeout') then seq end) as first_fail_seq,
        min(case when result = 'win' then seq end) as first_win_seq
    from attempts
    group by app_id, install_id, encounter
),
stuck as (
    -- Installs that failed before they ever won at the encounter.
    select app_id, install_id, encounter, first_fail_seq
    from firsts
    where first_fail_seq is not null and (first_win_seq is null or first_fail_seq < first_win_seq)
),
after_failure as (
    select
        s.app_id as app_id, s.install_id as install_id, s.encounter as encounter, s.first_fail_seq as first_fail_seq,
        max(case when a.seq = s.first_fail_seq then a.event_date end) as failure_date,
        max(case when a.seq = s.first_fail_seq then a.app_version end) as app_version,
        max(case when a.seq = s.first_fail_seq then a.client_ts end) as failed_ts,
        min(case when a.seq > s.first_fail_seq and a.result = 'win' then a.seq end) as win_seq,
        sum(case when a.seq > s.first_fail_seq then 1 else 0 end) as attempts_after
    from stuck s
    join attempts a on a.app_id = s.app_id and a.install_id = s.install_id and a.encounter = s.encounter and a.seq >= s.first_fail_seq
    group by s.app_id, s.install_id, s.encounter, s.first_fail_seq
),
per_install as (
    select
        f.app_id as app_id, f.install_id as install_id, f.encounter as encounter, f.failure_date as failure_date,
        f.app_version as app_version,
        f.attempts_after as attempts_after,
        case when f.win_seq is not null then 1 else 0 end as recovered,
        -- Attempts from the first failure to the win, both included.
        case when f.win_seq is not null then sum(case when a.seq <= f.win_seq then 1 else 0 end) end as attempts_to_recover,
        case when f.win_seq is not null
            then ({{ epoch_ms('max(case when a.seq = f.win_seq then a.client_ts end)') }} - {{ epoch_ms('max(f.failed_ts)') }}) / 60000.0
        end as minutes_to_recover
    from after_failure f
    join attempts a on a.app_id = f.app_id and a.install_id = f.install_id and a.encounter = f.encounter and a.seq >= f.first_fail_seq
    group by f.app_id, f.install_id, f.encounter, f.failure_date, f.app_version, f.attempts_after, f.win_seq
)
select
    app_id,
    failure_date,
    app_version,
    encounter,
    count(*) as failed_installs,
    sum(case when attempts_after > 0 then 1 else 0 end) as retried_installs,
    sum(recovered) as recovered_installs,
    sum(recovered) / count(*) as recovery_rate,
    {{ median_exact('attempts_to_recover') }} as median_attempts_to_recover,
    {{ median_exact('minutes_to_recover') }} as median_minutes_to_recover,
    {{ median_exact('case when recovered = 0 then attempts_after end') }} as median_retries_without_recovery,
    {{ refreshed_at() }} as refreshed_at
from per_install
group by app_id, failure_date, app_version, encounter
