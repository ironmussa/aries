-- Frame rate per app version, UTC day, device model and OS version, from the tech.performance
-- windows of the spec's optional tech module: how many windows, the median of their median frame
-- rate (fps_p50) and of their slowest frames (fps_p5), and the windows whose slowest frames fall
-- below 20 fps (visible stutter), as in tech_daily. Splits a high stutter rate by phone.
--   device_model, os_version  from the session_start of the window's session (the event the SDK
--                             always sends with the device), else from the window itself;
--                             '(unknown)' when neither has them.
--   scene, mode               the window's context.scene and context.mode, when the game sends
--                             them; '(none)' otherwise.
-- Boot loads stay in tech_daily: its rows and charts do not change. A game that does not send
-- the module has no rows.
with session_devices as (
    select app_id, install_id, session_id, device_model, os_version
    from (
        select app_id, install_id, session_id, device_model, os_version,
               row_number() over (partition by app_id, install_id, session_id order by seq) as n
        from {{ ref('stg_events') }}
        where event_name = 'session_start' and session_id is not null
    ) s
    where n = 1
),
windows as (
    select
        w.app_id as app_id,
        w.event_date as event_date,
        w.app_version as app_version,
        coalesce(nullif(s.device_model, ''), nullif(w.device_model, ''), '(unknown)') as device_model,
        coalesce(nullif(s.os_version, ''), nullif(w.os_version, ''), '(unknown)') as os_version,
        coalesce(nullif({{ json_prop_str('w.properties', "'scene'") }}, ''), '(none)') as scene,
        coalesce(nullif({{ json_prop_str('w.properties', "'mode'") }}, ''), '(none)') as mode,
        {{ json_num('w.properties', 'fps_p50') }} as fps_p50,
        {{ json_num('w.properties', 'fps_p5') }} as fps_p5
    from {{ ref('stg_events') }} w
    left join session_devices s
        on s.app_id = w.app_id and s.install_id = w.install_id and s.session_id = w.session_id
    where w.event_name = 'tech.performance'
)
select
    app_id,
    event_date as activity_date,
    app_version,
    device_model,
    os_version,
    scene,
    mode,
    count(*) as performance_windows,
    {{ median_exact('fps_p50') }} as median_fps,
    {{ median_exact('fps_p5') }} as median_fps_p5,
    sum(case when fps_p5 < 20 then 1 else 0 end) as stutter_windows,
    {{ refreshed_at() }} as refreshed_at
from windows
group by app_id, event_date, app_version, device_model, os_version, scene, mode
