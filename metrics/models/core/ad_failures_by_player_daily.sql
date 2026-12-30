-- Ad requests and their failures per player, country, device model, app version, format and UTC
-- day: is a failure spread over everyone, or concentrated in a few players, countries or phones?
--   player_key       a one-way hash of app and install id. It is stable across days, so a player's
--                    failures add up, and it is not the install id. No other identifier is here.
--   device_model     from the session_start of the event's session, as in tech_by_device, else from
--                    the event itself; '(unknown)' when neither has it.
--   country          the country the collector resolved for the event; '(unknown)' when it could not.
--   requests         accepted offers (ad_offer with accepted): the denominator of every rate. Only
--                    formats the player accepts, such as rewarded, have it.
--   displays         game_config.ad_show_event.
--   failures         game_config.ad_failure_event, any reason; and by the reasons that tell a
--                    connection problem apart: max_unreachable (online, but the ad network's
--                    servers did not answer), offline or no_internet, and load_timeout.
-- A failure can repeat across taps, so failures can exceed requests. Every reason and error code is
-- in ad_failures_daily. Only games with game_config.ad_failure_event have rows: without it,
-- requests would read as having no failures.
with config as (
    select app_id, ad_show_event, ad_failure_event
    from {{ ref('game_config') }}
    where coalesce(ad_failure_event, '') <> ''
),
session_devices as (
    select app_id, install_id, session_id, device_model
    from (
        select app_id, install_id, session_id, device_model,
               row_number() over (partition by app_id, install_id, session_id order by seq) as n
        from {{ ref('stg_events') }}
        where event_name = 'session_start' and session_id is not null
    ) s
    where n = 1
),
ad_events as (
    select
        e.app_id as app_id, e.install_id as install_id, e.session_id as session_id, e.event_date as event_date,
        coalesce(e.app_version, '(unknown)') as app_version,
        coalesce(nullif(e.country, ''), '(unknown)') as country,
        e.device_model as device_model,
        lower(coalesce({{ json_str('e.properties', 'format') }}, {{ json_str('e.properties', 'ad_format') }}, 'rewarded')) as format,
        case
            when e.event_name = c.ad_failure_event then 'failure'
            when e.event_name = c.ad_show_event then 'display'
            when {{ json_bool('e.properties', 'accepted') }} then 'request'
        end as kind,
        {{ json_str('e.properties', 'failure_reason') }} as failure_reason
    from {{ ref('stg_events') }} e
    join config c on c.app_id = e.app_id
    where e.event_name = 'ad_offer' or e.event_name = c.ad_show_event or e.event_name = c.ad_failure_event
),
located as (
    select
        a.app_id as app_id, a.event_date as event_date, a.app_version as app_version, a.country as country,
        coalesce(nullif(s.device_model, ''), nullif(a.device_model, ''), '(unknown)') as device_model,
        a.format as format, a.install_id as install_id, a.kind as kind, a.failure_reason as failure_reason
    from ad_events a
    left join session_devices s
        on s.app_id = a.app_id and s.install_id = a.install_id and s.session_id = a.session_id
    where a.kind is not null
)
select
    app_id,
    event_date as activity_date,
    app_version,
    country,
    device_model,
    format,
    {{ player_key('app_id', 'install_id') }} as player_key,
    sum(case when kind = 'request' then 1 else 0 end) as requests,
    sum(case when kind = 'display' then 1 else 0 end) as displays,
    sum(case when kind = 'failure' then 1 else 0 end) as failures,
    sum(case when kind = 'failure' and failure_reason = 'max_unreachable' then 1 else 0 end) as unreachable_failures,
    sum(case when kind = 'failure' and failure_reason in ('offline', 'no_internet') then 1 else 0 end) as offline_failures,
    sum(case when kind = 'failure' and failure_reason = 'load_timeout' then 1 else 0 end) as timeout_failures,
    {{ refreshed_at() }} as refreshed_at
from located
group by app_id, event_date, app_version, country, device_model, format, install_id
