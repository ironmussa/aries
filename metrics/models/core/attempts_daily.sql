-- Attempts per user: attempt_end events / daily active users.
with attempts as (
    select app_id, event_date, count(*) as attempts, count(distinct install_id) as players
    from {{ ref('stg_attempt_ends') }}
    group by app_id, event_date
)
select
    a.app_id as app_id,
    a.event_date as activity_date,
    a.attempts as attempts,
    a.players as players,
    d.dau as dau,
    {{ safe_div('a.attempts', 'd.dau') }} as attempts_per_user,
    {{ refreshed_at() }} as refreshed_at
from attempts a
join {{ ref('daily_active_users') }} d on d.app_id = a.app_id and d.activity_date = a.event_date
