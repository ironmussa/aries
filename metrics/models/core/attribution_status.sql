-- Why installs are or are not attributed: the last status a game reported for each install's
-- attribution lookup (events named by game_config.attribution_status_event, with a status
-- property, for example tagged, organic, empty, timeout, unsupported or error, and an optional
-- has_campaign flag), per install cohort, app version and the attribution Aries finally assigned.
-- An install whose game reported nothing shows as (none): typically it never granted analytics
-- consent, or its version does not send the event. lookups counts every report (a lookup can
-- repeat on restart until it settles).
with config as (
    select app_id, attribution_status_event
    from {{ ref('game_config') }}
    where coalesce(attribution_status_event, '') <> ''
),
reports as (
    select
        e.app_id as app_id, e.install_id as install_id, e.seq as seq,
        coalesce({{ json_str('e.properties', 'status') }}, 'unknown') as status,
        {{ json_bool('e.properties', 'has_campaign') }} as has_campaign
    from {{ ref('stg_events') }} e
    join config c on c.app_id = e.app_id and c.attribution_status_event = e.event_name
),
last_report as (
    select app_id, install_id, status, has_campaign, lookups
    from (
        select app_id, install_id, status, has_campaign,
               count(*) over (partition by app_id, install_id) as lookups,
               row_number() over (partition by app_id, install_id order by seq desc) as n
        from reports
    ) r
    where n = 1
)
select
    i.app_id as app_id,
    i.install_date as install_date,
    i.app_version as app_version,
    coalesce(r.status, '(none)') as status,
    coalesce(r.has_campaign, false) as has_campaign,
    i.attribution_source as attribution_source,
    count(*) as installs,
    sum(coalesce(r.lookups, 0)) as lookups,
    {{ refreshed_at() }} as refreshed_at
from {{ ref('installs') }} i
join config c on c.app_id = i.app_id
left join last_report r on r.app_id = i.app_id and r.install_id = i.install_id
group by i.app_id, i.install_date, i.app_version, coalesce(r.status, '(none)'), coalesce(r.has_campaign, false), i.attribution_source
