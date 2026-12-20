-- Journey funnel per install cohort and the app version it was installed with: for every step,
-- the installs of the cohort that reached it in their first session (journey_progress). Every
-- step has a row, with 0 when nobody reached it. Ratios (reached / cohort_size) are left to the
-- metrics. Summed over versions, the columns equal journey_funnel's.
with steps as (
    select app_id, funnel_id, step_index, max(step_name) as step_name, max(case when follow_on then 1 else 0 end) as follow_on
    from {{ ref('journey_steps') }}
    group by app_id, funnel_id, step_index
    union all
    select distinct app_id, funnel_id, 0 as step_index, 'first_open' as step_name, 0 as follow_on
    from {{ ref('journey_steps') }}
),
progress as (
    select p.app_id as app_id, p.funnel_id as funnel_id, p.cohort_date as cohort_date, i.app_version as app_version,
           p.install_id as install_id, p.step_index as step_index
    from {{ ref('journey_progress') }} p
    join {{ ref('installs') }} i on i.app_id = p.app_id and i.install_id = p.install_id
),
cohorts as (
    select app_id, funnel_id, cohort_date, app_version, count(distinct install_id) as cohort_size
    from progress
    where step_index = 0
    group by app_id, funnel_id, cohort_date, app_version
),
reached as (
    select app_id, funnel_id, cohort_date, app_version, step_index, count(distinct install_id) as installs_reached
    from progress
    group by app_id, funnel_id, cohort_date, app_version, step_index
)
select
    c.app_id as app_id,
    c.cohort_date as cohort_date,
    c.funnel_id as funnel_id,
    c.app_version as app_version,
    s.step_index as step_index,
    s.step_name as step_name,
    s.follow_on = 1 as follow_on,
    c.cohort_size as cohort_size,
    coalesce(r.installs_reached, 0) as installs_reached,
    {{ refreshed_at() }} as refreshed_at
from cohorts c
join steps s on s.app_id = c.app_id and s.funnel_id = c.funnel_id
left join reached r
    on r.app_id = c.app_id and r.funnel_id = c.funnel_id and r.cohort_date = c.cohort_date
   and r.app_version = c.app_version and r.step_index = s.step_index
