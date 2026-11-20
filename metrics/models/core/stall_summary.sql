-- Stalled installs per context: the "difficulty wall" view.
select
    app_id,
    context_key,
    count(*) as installs,
    sum(case when stalled then 1 else 0 end) as stalled_installs,
    sum(case when stalled then 1 else 0 end) / count(*) as stalled_share,
    {{ refreshed_at() }} as refreshed_at
from {{ ref('attempt_stall') }}
group by app_id, context_key
