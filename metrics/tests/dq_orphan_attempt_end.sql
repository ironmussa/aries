-- Every attempt_end has a matching attempt_start.
{{ config(severity='warn') }}
select e.app_id as app_id, e.install_id as install_id, e.attempt_id as attempt_id
from {{ ref('stg_events') }} e
left join (
    select distinct app_id, install_id, attempt_id, 1 as found
    from {{ ref('stg_events') }}
    where event_name = 'attempt_start'
) s on s.app_id = e.app_id and s.install_id = e.install_id and s.attempt_id = e.attempt_id
where e.event_name = 'attempt_end' and coalesce(s.found, 0) = 0
