-- Journey funnel cohorts and goal completions split by the install's attribution: source,
-- network, campaign and creative. goal_reached counts installs that reached the funnel's last
-- main step in their first session (journey_funnel.is_goal). Summed over attribution, the
-- columns equal journey_funnel's cohort and goal rows. Ratios are left to the metrics.
with goals as (
    select app_id, funnel_id, max(step_index) as goal_index
    from {{ ref('journey_steps') }}
    where not follow_on
    group by app_id, funnel_id
),
per_install as (
    select
        p.app_id as app_id, p.install_id as install_id, p.funnel_id as funnel_id, p.cohort_date as cohort_date,
        max(case when p.step_index = g.goal_index then 1 else 0 end) as reached_goal
    from {{ ref('journey_progress') }} p
    join goals g on g.app_id = p.app_id and g.funnel_id = p.funnel_id
    group by p.app_id, p.install_id, p.funnel_id, p.cohort_date
)
select
    x.app_id as app_id,
    x.cohort_date as cohort_date,
    i.app_version as app_version,
    x.funnel_id as funnel_id,
    i.attribution_source as attribution_source,
    i.network as network,
    i.network_app as network_app,
    i.campaign as campaign,
    coalesce(a.creative, '(none)') as creative,
    count(*) as cohort_size,
    sum(x.reached_goal) as goal_reached,
    {{ refreshed_at() }} as refreshed_at
from per_install x
join {{ ref('installs') }} i on i.app_id = x.app_id and i.install_id = x.install_id
left join {{ ref('install_attribution') }} a on a.app_id = x.app_id and a.install_id = x.install_id
group by x.app_id, x.cohort_date, i.app_version, x.funnel_id, i.attribution_source, i.network, i.network_app, i.campaign, coalesce(a.creative, '(none)')
