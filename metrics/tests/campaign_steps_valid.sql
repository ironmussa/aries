-- Campaign steps must be well formed: known operators with a property, rows of a step that agree on
-- name, event and amount_property, and steps numbered 1..n. Any row returned is an error in
-- seeds/campaign_steps.csv (deployments' rows are checked by docker/merge_campaign.py first).
with rows_ as (
    select app_id, step_index, step_name, event_name, nullif(property, '') as property,
           nullif(operator, '') as operator, coalesce(amount_property, '') as amount_property
    from {{ ref('campaign_steps') }}
),
bad_rows as (
    select app_id, step_index, 'operator must be eq or gte, with a property' as problem
    from rows_
    where (property is null) <> (operator is null) or (operator is not null and operator not in ('eq', 'gte')) or step_index < 1
),
steps as (
    select app_id, step_index, count(distinct step_name) as names, count(distinct event_name) as events, count(distinct amount_property) as amounts
    from rows_
    group by app_id, step_index
),
bad_steps as (
    select app_id, step_index, 'rows of a step disagree on name, event or amount_property' as problem
    from steps
    where names > 1 or events > 1 or amounts > 1
),
games as (
    select app_id, count(*) as step_count, max(step_index) as last_index from steps group by app_id
),
bad_games as (
    select app_id, last_index as step_index, 'steps must be numbered 1..n' as problem
    from games
    where last_index <> step_count
)
select * from bad_rows
union all
select * from bad_steps
union all
select * from bad_games
