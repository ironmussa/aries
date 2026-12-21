-- Stalled installs per context and install app version: the "difficulty wall" view.
select
    s.app_id as app_id,
    i.app_version as app_version,
    s.context_key as context_key,
    count(*) as installs,
    sum(case when s.stalled then 1 else 0 end) as stalled_installs,
    sum(case when s.stalled then 1 else 0 end) / count(*) as stalled_share,
    {{ refreshed_at() }} as refreshed_at
from {{ ref('attempt_stall') }} s
join {{ ref('installs') }} i on i.app_id = s.app_id and i.install_id = s.install_id
group by s.app_id, i.app_version, s.context_key
