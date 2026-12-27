-- One row per session of an install with an observed first open: its foreground seconds and its
-- UTC day after the install (day_n, by the session_start's server day). Seconds come from
-- session_end.duration_ms (foreground time only, also when recovered on the next launch). A session
-- with no session_end (the app was killed and never reopened, common for players who leave) takes
-- the largest session_pause.duration_ms, the foreground time up to its last move to the background
-- (estimated = 0: it is measured). With neither (SDK versions without session_pause, or a pause that
-- never arrived) it counts the time from its session_start to its last event, a lower bound that
-- may include short background periods (estimated = 1).
with starts as (
    select app_id, install_id, session_id, min(seq) as seq, min(client_ts) as start_ts, min(event_date) as event_date,
           max(case when {{ json_bool('properties', 'first_open') }} then 1 else 0 end) as first_open
    from {{ ref('stg_events') }}
    where event_name = 'session_start' and session_id is not null
    group by app_id, install_id, session_id
),
first_open as (
    select app_id, install_id, session_id
    from (
        select app_id, install_id, session_id,
               row_number() over (partition by app_id, install_id order by seq) as n
        from starts
        where first_open = 1
    ) f
    where n = 1
),
last_events as (
    select app_id, install_id, session_id, max(client_ts) as last_ts
    from {{ ref('stg_events') }}
    where session_id is not null
    group by app_id, install_id, session_id
),
ends as (
    select app_id, install_id, session_id, max(duration_ms) as duration_ms
    from {{ ref('stg_session_ends') }}
    group by app_id, install_id, session_id
),
pauses as (
    select app_id, install_id, session_id, max(duration_ms) as duration_ms
    from {{ ref('stg_session_pauses') }}
    group by app_id, install_id, session_id
)
select
    s.app_id as app_id,
    s.install_id as install_id,
    i.install_date as cohort_date,
    i.app_version as app_version,
    s.session_id as session_id,
    case when f.session_id is not null then 1 else 0 end as first_session,
    {{ days_between('i.install_date', 's.event_date') }} as day_n,
    coalesce(e.duration_ms / 1000.0, p.duration_ms / 1000.0, ({{ epoch_ms('l.last_ts') }} - {{ epoch_ms('s.start_ts') }}) / 1000.0) as seconds,
    case when e.duration_ms is null and p.duration_ms is null then 1 else 0 end as estimated,
    {{ refreshed_at() }} as refreshed_at
from starts s
join {{ ref('installs') }} i on i.app_id = s.app_id and i.install_id = s.install_id and not i.inferred
join (select distinct app_id, install_id from first_open) c on c.app_id = s.app_id and c.install_id = s.install_id
left join first_open f on f.app_id = s.app_id and f.install_id = s.install_id and f.session_id = s.session_id
left join last_events l on l.app_id = s.app_id and l.install_id = s.install_id and l.session_id = s.session_id
left join ends e on e.app_id = s.app_id and e.install_id = s.install_id and e.session_id = s.session_id
left join pauses p on p.app_id = s.app_id and p.install_id = s.install_id and p.session_id = s.session_id
