-- Errors a game reports, per error code, app version and UTC day: events named by
-- game_config.error_event, with an error_code property. Codes of the form boot.<stage>.<reason>
-- (a failure while the game starts) are split into stage and reason; other codes leave both
-- empty. first_session_players counts installs that hit the error in their first-open session,
-- the ones that may never have played. Only errors sent with analytics consent reach Aries, so a
-- game that fails before the player answers the consent prompt is invisible here: compare with the
-- installs whose first session is very short (playtime_sessions).
with config as (
    select app_id, error_event
    from {{ ref('game_config') }}
    where coalesce(error_event, '') <> ''
),
first_open as (
    select app_id, install_id, min(session_id) as session_id
    from {{ ref('stg_events') }}
    where event_name = 'session_start' and {{ json_bool('properties', 'first_open') }}
    group by app_id, install_id
),
errors as (
    select
        e.app_id as app_id, e.event_date as event_date, e.app_version as app_version, e.install_id as install_id,
        coalesce({{ json_str('e.properties', 'error_code') }}, 'unknown') as error_code,
        case when f.session_id = e.session_id then 1 else 0 end as first_session
    from {{ ref('stg_events') }} e
    join config c on c.app_id = e.app_id and c.error_event = e.event_name
    left join first_open f on f.app_id = e.app_id and f.install_id = e.install_id
)
select
    app_id,
    event_date as activity_date,
    app_version,
    error_code,
    case when error_code like 'boot.%' then {{ split_part('error_code', '.', 2) }} end as stage,
    case when error_code like 'boot.%' then {{ split_part('error_code', '.', 3) }} end as reason,
    count(*) as errors,
    count(distinct install_id) as players,
    count(distinct case when first_session = 1 then install_id end) as first_session_players,
    {{ refreshed_at() }} as refreshed_at
from errors
group by app_id, event_date, app_version, error_code
