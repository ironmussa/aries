-- No encounter has most of its first attempts excluded from pacing. A first attempt here is an
-- install's earliest attempt at the encounter, included or not; when more than half match
-- game_config.pacing_exclude (for example a game that marks real first rounds resumed=true), the
-- first-attempt clear rate rests on the few left and can look like a difficulty wall that is not
-- there. Encounters with fewer than 3 such installs are too small to tell and are skipped.
{{ config(severity='warn') }}
select
    app_id,
    encounter,
    -- Aliases differ from the columns: ClickHouse would read them inside the sums.
    sum(all_first_attempts) as first_attempts_any,
    sum(excluded_first_attempts) as first_attempts_excluded
from {{ ref('encounter_by_version') }}
group by app_id, encounter
having sum(all_first_attempts) >= 3 and 2 * sum(excluded_first_attempts) > sum(all_first_attempts)
