-- Stalled installs per context and install app version: the "difficulty wall" view.
-- context_mode and context_order come from the context's name (adventure_10_2: mode adventure,
-- order 10000002), so levels can be shown in the order they are played.
-- A game without an encounter_key has the whole context (JSON) here: it has no order.
select
    s.app_id as app_id,
    i.app_version as app_version,
    s.context_key as context_key,
    {{ encounter_mode('s.context_key') }} as context_mode,
    case when left(s.context_key, 1) = '{' then null
        else {{ number_in('s.context_key', 1) }} * 1000000 + {{ number_in('s.context_key', 2) }} end as context_order,
    count(*) as installs,
    sum(case when s.stalled then 1 else 0 end) as stalled_installs,
    sum(case when s.stalled then 1 else 0 end) / count(*) as stalled_share,
    {{ refreshed_at() }} as refreshed_at
from {{ ref('attempt_stall') }} s
join {{ ref('installs') }} i on i.app_id = s.app_id and i.install_id = s.install_id
group by s.app_id, i.app_version, s.context_key
