-- Every event of an install's first-open session that matches a journey step (journey_steps),
-- plus the first-open session_start itself as step 0 of every funnel of the app. A step matches
-- an event with its event_name when all of its conditions hold. Kept as a table because
-- journey_progress reads it once per step.
with conditions as (
    select
        app_id, funnel_id, step_index, step_name, event_name,
        nullif(property, '') as property,
        nullif(operator, '') as operator,
        value,
        follow_on
    from {{ ref('journey_steps') }}
),
steps as (
    select
        app_id, funnel_id, step_index,
        max(event_name) as event_name,
        max(case when follow_on then 1 else 0 end) as follow_on,
        count(property) as conditions
    from conditions
    group by app_id, funnel_id, step_index
),
first_open as (
    select app_id, install_id, session_id, seq, client_ts
    from (
        select
            app_id, install_id, session_id, seq, client_ts,
            row_number() over (partition by app_id, install_id order by seq) as n
        from {{ ref('stg_events') }}
        where event_name = 'session_start' and {{ json_bool('properties', 'first_open') }}
    ) f
    where n = 1
),
candidates as (
    select e.app_id as app_id, e.install_id as install_id, e.seq as seq, e.client_ts as client_ts, e.event_name as event_name, e.properties as properties
    from {{ ref('stg_events') }} e
    join first_open f on f.app_id = e.app_id and f.install_id = e.install_id and f.session_id = e.session_id
    where e.seq > f.seq
),
evaluated as (
    select
        c.app_id as app_id, c.install_id as install_id, c.seq as seq, c.client_ts as client_ts,
        s.funnel_id as funnel_id, s.step_index as step_index, s.follow_on as follow_on, s.conditions as conditions,
        sum(case
            when k.property is null then 0
            when k.operator = 'eq' and {{ json_prop_str('c.properties', 'k.property') }} = k.value then 1
            when k.operator = 'gte' and {{ json_prop_num('c.properties', 'k.property') }} >= CAST(k.value AS {{ dbt.type_float() }}) then 1
            else 0
        end) as met
    from candidates c
    join steps s on s.app_id = c.app_id and s.event_name = c.event_name
    left join conditions k
        on k.app_id = s.app_id and k.funnel_id = s.funnel_id and k.step_index = s.step_index and k.property is not null
    group by c.app_id, c.install_id, c.seq, c.client_ts, s.funnel_id, s.step_index, s.follow_on, s.conditions
)
select app_id, install_id, funnel_id, 0 as step_index, 0 as follow_on, f.seq as seq, f.client_ts as client_ts, {{ refreshed_at() }} as refreshed_at
from first_open f
join (select distinct app_id as funnel_app_id, funnel_id from steps) a on a.funnel_app_id = f.app_id
union all
select app_id, install_id, funnel_id, step_index, follow_on, seq, client_ts, {{ refreshed_at() }} as refreshed_at
from evaluated
where met = conditions
