-- For each install cohort, funnel and follow-on step (a milestone in any order, such as the first
-- merge): installs that reached it in their first-open session, by the end of day 0 and by the end
-- of day 1 (UTC server days, any session). A milestone that usually comes after the first session
-- shows up here, not in journey_funnel. The cohort is journey_funnel's: installs with an observed
-- first-open session. The day columns are empty until that day has ended.
with cohorts as (
    select app_id, install_id, funnel_id, cohort_date, app_version
    from {{ ref('journey_progress') }}
    where step_index = 0
),
steps as (
    select app_id, funnel_id, step_index, max(step_name) as step_name
    from {{ ref('journey_steps') }}
    where follow_on
    group by app_id, funnel_id, step_index
),
first_open as (
    select app_id, install_id, funnel_id, client_ts
    from {{ ref('journey_step_events') }}
    where step_index = 0
),
reached as (
    -- Each install's earliest match: in the first session, and by day (a first session that
    -- crosses midnight counts for the day it began).
    select
        app_id, install_id, funnel_id, step_index,
        max(first_session) as in_first_session,
        min(case when first_session = 1 then 0 else day_n end) as first_day,
        min(client_ts) as first_ts
    from {{ ref('journey_step_events') }}
    where follow_on = 1 and (first_session = 1 or day_n <= 1)
    group by app_id, install_id, funnel_id, step_index
),
grid as (
    select
        c.app_id as app_id, c.funnel_id as funnel_id, c.cohort_date as cohort_date, c.app_version as app_version,
        s.step_index as step_index, s.step_name as step_name,
        coalesce(r.in_first_session, 0) as in_first_session,
        r.first_day as first_day,
        ({{ epoch_ms('r.first_ts') }} - {{ epoch_ms('o.client_ts') }}) / 1000.0 as seconds_from_first_open
    from cohorts c
    join steps s on s.app_id = c.app_id and s.funnel_id = c.funnel_id
    join first_open o on o.app_id = c.app_id and o.install_id = c.install_id and o.funnel_id = c.funnel_id
    left join reached r
        on r.app_id = c.app_id and r.install_id = c.install_id and r.funnel_id = c.funnel_id and r.step_index = s.step_index
)
select
    app_id,
    cohort_date,
    app_version,
    funnel_id,
    step_index,
    step_name,
    count(*) as cohort_size,
    sum(in_first_session) as reached_first_session,
    case when cohort_date < {{ as_of_date() }} then sum(case when first_day = 0 then 1 else 0 end) end as reached_d0,
    case when {{ add_days('cohort_date', 1) }} < {{ as_of_date() }} then sum(case when first_day <= 1 then 1 else 0 end) end as reached_d1,
    sum(in_first_session) / count(*) as rate_first_session,
    case when cohort_date < {{ as_of_date() }} then sum(case when first_day = 0 then 1 else 0 end) / count(*) end as rate_d0,
    case when {{ add_days('cohort_date', 1) }} < {{ as_of_date() }} then sum(case when first_day <= 1 then 1 else 0 end) / count(*) end as rate_d1,
    {{ median_exact('seconds_from_first_open') }} as median_seconds_from_first_open_d1,
    {{ refreshed_at() }} as refreshed_at
from grid
group by app_id, cohort_date, app_version, funnel_id, step_index, step_name
