-- For each install cohort and N in playtime_minutes: new installs whose foreground play reached
-- N minutes in the first-open session, by the end of day 0 and by the end of day 1 (all their
-- sessions, UTC days) / new installs with an observed first open. Play time comes from
-- playtime_sessions. The day columns are empty until that day has ended. Also the median play
-- time of the cohort in the first session, D0 and by D1 (installs with no time count as 0).
with per_install as (
    select
        app_id, install_id, cohort_date, app_version,
        sum(case when first_session = 1 then seconds else 0 end) / 60.0 as first_session_minutes,
        sum(case when day_n = 0 then seconds else 0 end) / 60.0 as d0_minutes,
        sum(case when day_n <= 1 then seconds else 0 end) / 60.0 as d1_minutes
    from {{ ref('playtime_sessions') }}
    group by app_id, install_id, cohort_date, app_version
),
cohorts as (
    select
        app_id, cohort_date, app_version, count(*) as cohort_size,
        {{ median_exact('first_session_minutes') }} as median_first_session_minutes,
        {{ median_exact('d0_minutes') }} as median_d0_minutes,
        {{ median_exact('d1_minutes') }} as median_d1_minutes
    from per_install
    group by app_id, cohort_date, app_version
),
reached as (
    select
        p.app_id as app_id, p.cohort_date as cohort_date, p.app_version as app_version, m.minutes as minutes,
        sum(case when p.first_session_minutes >= m.minutes then 1 else 0 end) as reached_first_session,
        sum(case when p.d0_minutes >= m.minutes then 1 else 0 end) as reached_d0,
        sum(case when p.d1_minutes >= m.minutes then 1 else 0 end) as reached_d1
    from per_install p
    cross join {{ ref('playtime_minutes') }} m
    group by p.app_id, p.cohort_date, p.app_version, m.minutes
)
select
    r.app_id as app_id,
    r.cohort_date as cohort_date,
    r.app_version as app_version,
    r.minutes as minutes,
    c.cohort_size as cohort_size,
    r.reached_first_session as reached_first_session,
    case when r.cohort_date < {{ as_of_date() }} then r.reached_d0 end as reached_d0,
    case when {{ add_days('r.cohort_date', 1) }} < {{ as_of_date() }} then r.reached_d1 end as reached_d1,
    r.reached_first_session / c.cohort_size as rate_first_session,
    case when r.cohort_date < {{ as_of_date() }} then r.reached_d0 / c.cohort_size end as rate_d0,
    case when {{ add_days('r.cohort_date', 1) }} < {{ as_of_date() }} then r.reached_d1 / c.cohort_size end as rate_d1,
    c.median_first_session_minutes as median_first_session_minutes,
    case when r.cohort_date < {{ as_of_date() }} then c.median_d0_minutes end as median_d0_minutes,
    case when {{ add_days('r.cohort_date', 1) }} < {{ as_of_date() }} then c.median_d1_minutes end as median_d1_minutes,
    {{ refreshed_at() }} as refreshed_at
from reached r
join cohorts c on c.app_id = r.app_id and c.cohort_date = r.cohort_date and c.app_version = r.app_version
