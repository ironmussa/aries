-- Dn retention (same definition as `retention`) split by how far each install got in a
-- journey funnel in its first-open session: the last main step it reached. Summed over
-- furthest_step_index, cohort_size and retained_installs equal the funnel cohort's retention.
with furthest as (
    select app_id, install_id, funnel_id, cohort_date, app_version, max(step_index) as furthest_step_index
    from {{ ref('journey_progress') }}
    where not follow_on
    group by app_id, install_id, funnel_id, cohort_date, app_version
),
names as (
    select app_id, funnel_id, step_index, max(step_name) as step_name
    from {{ ref('journey_steps') }}
    group by app_id, funnel_id, step_index
),
cohort_days as (
    select f.app_id, f.install_id, f.funnel_id, f.cohort_date, f.app_version, f.furthest_step_index, d.day_n,
           {{ add_days('f.cohort_date', 'd.day_n') }} as target_date
    from furthest f
    cross join {{ ref('retention_days') }} d
),
activity as (
    select distinct app_id, install_id, event_date, 1 as hit
    from {{ ref('stg_session_starts') }}
),
joined as (
    select c.app_id, c.funnel_id, c.cohort_date, c.app_version, c.furthest_step_index, c.day_n, c.target_date, coalesce(a.hit, 0) as retained
    from cohort_days c
    left join activity a on a.app_id = c.app_id and a.install_id = c.install_id and a.event_date = c.target_date
)
select
    j.app_id as app_id,
    j.cohort_date as cohort_date,
    j.app_version as app_version,
    j.funnel_id as funnel_id,
    j.furthest_step_index as furthest_step_index,
    coalesce(n.step_name, 'first_open') as furthest_step_name,
    j.day_n as day_n,
    count(*) as cohort_size,
    case when max(j.target_date) < {{ as_of_date() }} then sum(j.retained) end as retained_installs,
    case when max(j.target_date) < {{ as_of_date() }} then sum(j.retained) / count(*) end as retention,
    {{ refreshed_at() }} as refreshed_at
from joined j
left join names n on n.app_id = j.app_id and n.funnel_id = j.funnel_id and n.step_index = j.furthest_step_index
group by j.app_id, j.cohort_date, j.app_version, j.funnel_id, j.furthest_step_index, coalesce(n.step_name, 'first_open'), j.day_n
