-- Journey funnels must be well formed: known operators, a property for every operator, rows of
-- a step that agree on name, event and follow_on, and main steps numbered 1..n with no gaps and
-- at most journey_max_steps of them. Any row returned is an error in seeds/journey_steps.csv.
with rows_ as (
    select app_id, funnel_id, step_index, step_name, event_name, nullif(property, '') as property, nullif(operator, '') as operator, follow_on
    from {{ ref('journey_steps') }}
),
bad_rows as (
    select app_id, funnel_id, step_index, 'operator must be eq or gte, with a property' as problem
    from rows_
    where (property is null) <> (operator is null) or (operator is not null and operator not in ('eq', 'gte')) or step_index < 1
),
steps as (
    select app_id, funnel_id, step_index,
           count(distinct step_name) as names, count(distinct event_name) as events,
           count(distinct case when follow_on then 1 else 0 end) as kinds,
           max(case when follow_on then 1 else 0 end) as is_follow_on
    from rows_
    group by app_id, funnel_id, step_index
),
bad_steps as (
    select app_id, funnel_id, step_index, 'rows of a step disagree on name, event or follow_on' as problem
    from steps
    where names > 1 or events > 1 or kinds > 1
),
main_steps as (
    select app_id, funnel_id, count(*) as main_count, max(step_index) as last_index
    from steps
    where is_follow_on = 0
    group by app_id, funnel_id
),
bad_funnels as (
    select app_id, funnel_id, last_index as step_index, 'main steps must be 1..n, at most journey_max_steps' as problem
    from main_steps
    where last_index <> main_count or main_count > {{ var('journey_max_steps') }}
)
select * from bad_rows
union all
select * from bad_steps
union all
select * from bad_funnels
