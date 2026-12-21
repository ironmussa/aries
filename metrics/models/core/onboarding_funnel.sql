-- For each cohort, funnel and step: share of the cohort's installs that completed or
-- skipped the step.
with cohorts as (
    select app_id, install_date, app_version, count(*) as cohort_size
    from {{ ref('installs') }}
    group by app_id, install_date, app_version
),
reached as (
    select i.app_id as app_id, i.install_date as install_date, i.app_version as app_version, o.funnel_id as funnel_id, o.step_index as step_index, max(o.step_name) as step_name,
           count(distinct o.install_id) as installs_reached
    from {{ ref('stg_onboarding_steps') }} o
    join {{ ref('installs') }} i on i.app_id = o.app_id and i.install_id = o.install_id
    where o.status in ('complete', 'skip')
    group by i.app_id, i.install_date, i.app_version, o.funnel_id, o.step_index
)
select
    r.app_id as app_id,
    r.install_date as cohort_date,
    r.app_version as app_version,
    r.funnel_id as funnel_id,
    r.step_index as step_index,
    r.step_name as step_name,
    r.installs_reached as installs_reached,
    c.cohort_size as cohort_size,
    r.installs_reached / c.cohort_size as conversion,
    {{ refreshed_at() }} as refreshed_at
from reached r
join cohorts c on c.app_id = r.app_id and c.install_date = r.install_date and c.app_version = r.app_version
