{%- set max_steps = var('journey_max_steps') | int -%}
-- One row per install, funnel and step it reached in its first-open session. Main steps form
-- a closed, ordered funnel: step k is the earliest matching event after step k-1 (by seq).
-- Follow-on steps are reached by any matching event in that session, in any order.
-- The chain is unrolled up to journey_max_steps, since recursive SQL differs between engines.
with step_events as (
    select app_id, install_id, funnel_id, step_index, follow_on, seq, client_ts
    from {{ ref('journey_step_events') }}
    where first_session = 1
),
chain_0 as (
    select app_id, install_id, funnel_id, seq as seq_0
    from step_events
    where step_index = 0
),
{%- for k in range(1, max_steps + 1) %}
chain_{{ k }} as (
    select
        p.app_id as app_id, p.install_id as install_id, p.funnel_id as funnel_id,
        {%- for j in range(k) %}
        p.seq_{{ j }} as seq_{{ j }},
        {%- endfor %}
        min(case when m.seq > p.seq_{{ k - 1 }} then m.seq end) as seq_{{ k }}
    from chain_{{ k - 1 }} p
    left join (
        select app_id, install_id, funnel_id, seq from step_events where step_index = {{ k }} and follow_on = 0
    ) m on m.app_id = p.app_id and m.install_id = p.install_id and m.funnel_id = p.funnel_id
    group by p.app_id, p.install_id, p.funnel_id{% for j in range(k) %}, p.seq_{{ j }}{% endfor %}
),
{%- endfor %}
main_steps as (
    select
        c.app_id as app_id, c.install_id as install_id, c.funnel_id as funnel_id, n.step_index as step_index,
        case n.step_index {% for k in range(0, max_steps + 1) %}when {{ k }} then c.seq_{{ k }} {% endfor %}end as seq,
        case n.step_index {% for k in range(1, max_steps + 1) %}when {{ k }} then c.seq_{{ k - 1 }} {% endfor %}end as previous_seq
    from chain_{{ max_steps }} c
    cross join (select 0 as step_index union all select n as step_index from {{ ref('numbers') }} where n <= {{ max_steps }}) n
),
follow_on_steps as (
    select app_id, install_id, funnel_id, step_index, min(seq) as seq
    from step_events
    where follow_on = 1
    group by app_id, install_id, funnel_id, step_index
),
reached as (
    select app_id, install_id, funnel_id, step_index, 0 as follow_on, seq, previous_seq from main_steps where seq is not null
    union all
    select app_id, install_id, funnel_id, step_index, 1 as follow_on, seq, case when 1 = 0 then seq end as previous_seq from follow_on_steps
),
names as (
    select app_id, funnel_id, step_index, max(step_name) as step_name
    from {{ ref('journey_steps') }}
    group by app_id, funnel_id, step_index
)
select
    r.app_id as app_id,
    r.install_id as install_id,
    i.install_date as cohort_date,
    i.app_version as app_version,
    r.funnel_id as funnel_id,
    r.step_index as step_index,
    coalesce(s.step_name, 'first_open') as step_name,
    r.follow_on = 1 as follow_on,
    e.client_ts as reached_ts,
    ({{ epoch_ms('e.client_ts') }} - {{ epoch_ms('p.client_ts') }}) / 1000.0 as seconds_from_previous,
    ({{ epoch_ms('e.client_ts') }} - {{ epoch_ms('o.client_ts') }}) / 1000.0 as seconds_from_first_open,
    {{ refreshed_at() }} as refreshed_at
from reached r
join {{ ref('installs') }} i on i.app_id = r.app_id and i.install_id = r.install_id
join step_events e
    on e.app_id = r.app_id and e.install_id = r.install_id and e.funnel_id = r.funnel_id and e.step_index = r.step_index and e.seq = r.seq
join step_events o
    on o.app_id = r.app_id and o.install_id = r.install_id and o.funnel_id = r.funnel_id and o.step_index = 0
left join step_events p
    on p.app_id = r.app_id and p.install_id = r.install_id and p.funnel_id = r.funnel_id and p.step_index = r.step_index - 1 and p.seq = r.previous_seq
left join names s on s.app_id = r.app_id and s.funnel_id = r.funnel_id and s.step_index = r.step_index
