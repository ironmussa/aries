-- For each install cohort, funnel and step: installs that reached the step in their first-open
-- session (journey_progress), the share of the cohort and of the previous step, the drop-off,
-- and median times. Every configured step has a row, also when no install reached it.
-- The cohort is the installs with an observed first-open session (step 0).
with steps as (
    select app_id, funnel_id, step_index, max(step_name) as step_name, max(case when follow_on then 1 else 0 end) as follow_on
    from {{ ref('journey_steps') }}
    group by app_id, funnel_id, step_index
    union all
    select distinct app_id, funnel_id, 0 as step_index, 'first_open' as step_name, 0 as follow_on
    from {{ ref('journey_steps') }}
),
goals as (
    select app_id, funnel_id, max(step_index) as goal_index
    from steps
    where follow_on = 0
    group by app_id, funnel_id
),
cohorts as (
    select app_id, funnel_id, cohort_date, app_version, count(*) as cohort_size
    from {{ ref('journey_progress') }}
    where step_index = 0
    group by app_id, funnel_id, cohort_date, app_version
),
per_step as (
    select
        app_id, funnel_id, cohort_date, app_version, step_index,
        count(*) as installs_reached,
        {{ median_exact('seconds_from_previous') }} as median_seconds_from_previous,
        {{ median_exact('seconds_from_first_open') }} as median_seconds_from_first_open
    from {{ ref('journey_progress') }}
    group by app_id, funnel_id, cohort_date, app_version, step_index
),
grid as (
    select
        c.app_id as app_id, c.funnel_id as funnel_id, c.cohort_date as cohort_date, c.app_version as app_version, c.cohort_size as cohort_size,
        s.step_index as step_index, s.step_name as step_name, s.follow_on as follow_on,
        coalesce(r.installs_reached, 0) as installs_reached,
        r.median_seconds_from_previous as median_seconds_from_previous,
        r.median_seconds_from_first_open as median_seconds_from_first_open
    from cohorts c
    join steps s on s.app_id = c.app_id and s.funnel_id = c.funnel_id
    left join per_step r
        on r.app_id = c.app_id and r.funnel_id = c.funnel_id and r.cohort_date = c.cohort_date and r.app_version = c.app_version and r.step_index = s.step_index
)
select
    g.app_id as app_id,
    g.cohort_date as cohort_date,
    g.app_version as app_version,
    g.funnel_id as funnel_id,
    g.step_index as step_index,
    g.step_name as step_name,
    g.follow_on = 1 as follow_on,
    g.step_index = o.goal_index as is_goal,
    g.installs_reached as installs_reached,
    g.cohort_size as cohort_size,
    -- Main steps compare with the previous main step; follow-on steps with the whole cohort.
    case when g.follow_on = 1 or g.step_index = 0 then g.cohort_size else prev.installs_reached end as previous_reached,
    case when g.follow_on = 0 and g.step_index > 0 then prev.installs_reached - g.installs_reached end as dropped_installs,
    g.installs_reached / g.cohort_size as conversion,
    {{ safe_div('g.installs_reached', 'case when g.follow_on = 1 or g.step_index = 0 then g.cohort_size else prev.installs_reached end') }} as step_conversion,
    g.median_seconds_from_previous as median_seconds_from_previous,
    g.median_seconds_from_first_open as median_seconds_from_first_open,
    {{ refreshed_at() }} as refreshed_at
from grid g
join goals o on o.app_id = g.app_id and o.funnel_id = g.funnel_id
left join grid prev
    on prev.app_id = g.app_id and prev.funnel_id = g.funnel_id and prev.cohort_date = g.cohort_date and prev.app_version = g.app_version
    and prev.step_index = g.step_index - 1 and prev.follow_on = 0
