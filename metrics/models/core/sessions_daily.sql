-- Sessions per user: session_start events / installs with a session that day.
-- Median length: exact median of session_end.duration_ms, excluding recovered sessions.
with starts as (
    select app_id, event_date, count(*) as sessions, count(distinct install_id) as users
    from {{ ref('stg_session_starts') }}
    group by app_id, event_date
),
lengths as (
    select app_id, event_date, {{ median_exact('duration_ms') }} as median_session_ms
    from {{ ref('stg_session_ends') }}
    where not recovered
    group by app_id, event_date
)
select
    s.app_id as app_id,
    s.event_date as activity_date,
    s.sessions as sessions,
    s.users as users,
    {{ safe_div('s.sessions', 's.users') }} as sessions_per_user,
    l.median_session_ms as median_session_ms,
    {{ refreshed_at() }} as refreshed_at
from starts s
left join lengths l on l.app_id = s.app_id and l.event_date = s.event_date
