-- Live-event (campaign) reach and participation. For each campaign and step (campaign_steps):
-- distinct installs with a matching event that carries the campaign id (game_config.campaign_key,
-- default campaign_id, looked up in properties then in context), the share of the previous step,
-- and the summed amount_property (for example Diamonds paid by goals). Steps are counted
-- independently (a player who opened without a recorded view still counts as opened).
-- active_players is the installs active on any day the campaign had a recorded event: the reach
-- denominator. It approximates eligible players, which the events do not record.
with conditions as (
    select app_id, step_index, step_name, event_name,
           nullif(property, '') as property, nullif(operator, '') as operator, value,
           nullif(amount_property, '') as amount_property
    from {{ ref('campaign_steps') }}
),
steps as (
    select app_id, step_index, max(step_name) as step_name, max(event_name) as event_name,
           max(amount_property) as amount_property, count(property) as conditions
    from conditions
    group by app_id, step_index
),
config as (
    select app_id, coalesce(nullif(campaign_key, ''), 'campaign_id') as campaign_key from {{ ref('game_config') }}
),
candidates as (
    select
        e.app_id as app_id, coalesce(e.app_version, '(unknown)') as app_version, e.install_id as install_id, e.event_id as event_id, e.event_date as event_date,
        e.properties as properties, s.step_index as step_index, s.conditions as conditions, s.amount_property as amount_property,
        {{ json_prop_str('e.properties', "coalesce(c.campaign_key, 'campaign_id')") }} as campaign_id
    from {{ ref('stg_events') }} e
    join steps s on s.app_id = e.app_id and s.event_name = e.event_name
    left join config c on c.app_id = e.app_id
),
evaluated as (
    select
        x.app_id as app_id, x.app_version as app_version, x.install_id as install_id, x.event_id as event_id, x.event_date as event_date,
        x.campaign_id as campaign_id, x.step_index as step_index, x.conditions as conditions,
        max(case when x.amount_property is null then 0 else coalesce({{ json_prop_num('x.properties', 'x.amount_property') }}, 0) end) as amount,
        sum(case
            when k.property is null then 0
            when k.operator = 'eq' and {{ json_prop_str('x.properties', 'k.property') }} = k.value then 1
            when k.operator = 'gte' and {{ json_prop_num('x.properties', 'k.property') }} >= CAST(k.value AS {{ dbt.type_float() }}) then 1
            else 0
        end) as met
    from candidates x
    left join conditions k on k.app_id = x.app_id and k.step_index = x.step_index and k.property is not null
    where x.campaign_id is not null and x.campaign_id <> ''
    group by x.app_id, x.app_version, x.install_id, x.event_id, x.event_date, x.campaign_id, x.step_index, x.conditions
),
matches as (
    select * from evaluated where met = conditions
),
campaigns as (
    select app_id, app_version, campaign_id, min(event_date) as first_date, max(event_date) as last_date
    from matches
    group by app_id, app_version, campaign_id
),
active as (
    select c.app_id as app_id, c.app_version as app_version, c.campaign_id as campaign_id, count(distinct d.install_id) as active_players
    from campaigns c
    join (select distinct app_id, coalesce(app_version, '(unknown)') as app_version, install_id, event_date from {{ ref('stg_events') }}) d
        on d.app_id = c.app_id and d.app_version = c.app_version
    where d.event_date >= c.first_date and d.event_date <= c.last_date
    group by c.app_id, c.app_version, c.campaign_id
),
per_step as (
    select app_id, app_version, campaign_id, step_index, count(distinct install_id) as players, count(*) as events, sum(amount) as amount
    from matches
    group by app_id, app_version, campaign_id, step_index
),
grid as (
    select
        c.app_id as app_id, c.app_version as app_version, c.campaign_id as campaign_id, c.first_date as first_date, c.last_date as last_date,
        s.step_index as step_index, s.step_name as step_name,
        coalesce(p.players, 0) as players, coalesce(p.events, 0) as events, coalesce(p.amount, 0) as amount
    from campaigns c
    join steps s on s.app_id = c.app_id
    left join per_step p on p.app_id = c.app_id and p.app_version = c.app_version and p.campaign_id = c.campaign_id and p.step_index = s.step_index
)
select
    g.app_id as app_id,
    g.app_version as app_version,
    g.campaign_id as campaign_id,
    g.first_date as first_date,
    g.last_date as last_date,
    g.step_index as step_index,
    g.step_name as step_name,
    g.players as players,
    g.events as events,
    g.amount as amount,
    case when g.step_index = 1 then a.active_players else prev.players end as previous_players,
    {{ safe_div('g.players', 'case when g.step_index = 1 then a.active_players else prev.players end') }} as step_conversion,
    a.active_players as active_players,
    {{ safe_div('g.players', 'a.active_players') }} as reach,
    {{ refreshed_at() }} as refreshed_at
from grid g
join active a on a.app_id = g.app_id and a.app_version = g.app_version and a.campaign_id = g.campaign_id
left join grid prev on prev.app_id = g.app_id and prev.app_version = g.app_version and prev.campaign_id = g.campaign_id and prev.step_index = g.step_index - 1
