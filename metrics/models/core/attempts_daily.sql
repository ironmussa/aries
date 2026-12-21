-- Attempts per user: attempt_end events / daily active users.
with raw_attempts as (
    select app_id, event_date, coalesce(app_version, '(unknown)') as app_version, install_id
    from {{ ref('stg_attempt_ends') }}
),
attempts as (
    select app_id, event_date, app_version, count(*) as attempts, count(distinct install_id) as players
    from raw_attempts
    group by app_id, event_date, app_version
)
select
    a.app_id as app_id,
    a.event_date as activity_date,
    a.app_version as app_version,
    a.attempts as attempts,
    a.players as players,
    d.dau as dau,
    {{ safe_div('a.attempts', 'd.dau') }} as attempts_per_user,
    {{ refreshed_at() }} as refreshed_at
from attempts a
join {{ ref('daily_active_users') }} d on d.app_id = a.app_id and d.activity_date = a.event_date and d.app_version = a.app_version
