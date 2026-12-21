-- Technical health per app version and UTC day, from the optional tech module of the spec:
--   boot loads    tech.load with phase boot: how many, and the median and 90th percentile time;
--   performance   tech.performance windows: the median of their median frame rate (fps_p50) and of
--                 their slowest frames (fps_p5), and the windows whose slowest frames fall below
--                 20 fps (visible stutter).
-- A game that does not send the module has no rows.
with loads as (
    select app_id, event_date, app_version, {{ json_num('properties', 'duration_ms') }} as duration_ms
    from {{ ref('stg_events') }}
    where event_name = 'tech.load' and {{ json_str('properties', 'phase') }} = 'boot'
),
windows as (
    select app_id, event_date, app_version,
           {{ json_num('properties', 'fps_p50') }} as fps_p50,
           {{ json_num('properties', 'fps_p5') }} as fps_p5
    from {{ ref('stg_events') }}
    where event_name = 'tech.performance'
),
load_days as (
    select app_id, event_date, app_version,
           count(*) as boot_loads,
           {{ median_exact('duration_ms') }} as median_boot_ms,
           {{ quantile_exact('duration_ms', 0.9) }} as p90_boot_ms
    from loads
    group by app_id, event_date, app_version
),
window_days as (
    select app_id, event_date, app_version,
           count(*) as performance_windows,
           {{ median_exact('fps_p50') }} as median_fps,
           {{ median_exact('fps_p5') }} as median_fps_p5,
           sum(case when fps_p5 < 20 then 1 else 0 end) as stutter_windows
    from windows
    group by app_id, event_date, app_version
),
keys as (
    select distinct app_id, event_date, app_version from (
        select app_id, event_date, app_version from load_days
        union all
        select app_id, event_date, app_version from window_days
    ) k
)
select
    k.app_id as app_id,
    k.event_date as activity_date,
    k.app_version as app_version,
    coalesce(l.boot_loads, 0) as boot_loads,
    l.median_boot_ms as median_boot_ms,
    l.p90_boot_ms as p90_boot_ms,
    coalesce(w.performance_windows, 0) as performance_windows,
    w.median_fps as median_fps,
    w.median_fps_p5 as median_fps_p5,
    coalesce(w.stutter_windows, 0) as stutter_windows,
    {{ refreshed_at() }} as refreshed_at
from keys k
left join load_days l on l.app_id = k.app_id and l.event_date = k.event_date and l.app_version = k.app_version
left join window_days w on w.app_id = k.app_id and w.event_date = k.event_date and w.app_version = k.app_version
