-- New installs per app, UTC day and the version they were installed with (installs.app_version),
-- with a warning when that version is suspect. A release whose native bridge returns no version
-- name sends a fallback one (such as 0.1.0), and its installs mix with those of real old versions.
-- suspect_reason, in this order:
--   fallback       the version is one of the game's fallback_versions (game_config), or unknown
--   below_minimum  the version is below the game's min_version (game_config)
--   reappeared     the version is older than the latest version, which was first installed on an
--                  earlier day, and had no new installs for at least version_reappear_days days (or
--                  never before): a stale build, or a fallback version the game does not list
-- The latest version of a day is the highest (major.minor.patch) version first installed on or
-- before it that is neither fallback nor below the minimum. A steady trickle of installs on an
-- older version (players who cannot update) is not flagged: only a return after a gap. Nor are the
-- versions of an app's first days, when several releases start sending data at once.
with config as (
    select app_id,
           ';' || coalesce(fallback_versions, '') || ';' as fallback_list,
           coalesce(min_version, '') as min_version
    from {{ ref('game_config') }}
),
daily as (
    select app_id, install_date, app_version,
           count(*) as installs,
           sum(case when inferred then 1 else 0 end) as inferred_installs
    from {{ ref('installs') }}
    group by app_id, install_date, app_version
),
versions as (
    select
        d.app_id as app_id,
        d.app_version as app_version,
        min(d.install_date) as first_install_date,
        max({{ version_key('d.app_version') }}) as version_key,
        max(case when d.app_version = '(unknown)' or {{ contains_text('c.fallback_list', "';' || d.app_version || ';'") }} then 1 else 0 end) as is_fallback,
        max(case when c.min_version <> '' and {{ version_key('d.app_version') }} < {{ version_key('c.min_version') }} then 1 else 0 end) as below_minimum
    from daily d
    left join config c on c.app_id = d.app_id
    group by d.app_id, d.app_version
),
days as (
    select distinct app_id, install_date from daily
),
latest as (
    select
        d.app_id as app_id,
        d.install_date as install_date,
        max(case when v.first_install_date <= d.install_date and v.is_fallback = 0 and v.below_minimum = 0 then v.version_key end) as latest_key
    from days d
    join versions v on v.app_id = d.app_id
    group by d.app_id, d.install_date
),
latest_named as (
    select
        l.app_id as app_id,
        l.install_date as install_date,
        max(l.latest_key) as latest_key,
        max(case when v.first_install_date <= l.install_date and v.is_fallback = 0 and v.below_minimum = 0 then v.app_version end) as latest_version,
        min(case when v.is_fallback = 0 and v.below_minimum = 0 then v.first_install_date end) as latest_version_since
    from latest l
    left join versions v on v.app_id = l.app_id and v.version_key = l.latest_key
    group by l.app_id, l.install_date
),
previous as (
    select
        d.app_id as app_id,
        d.app_version as app_version,
        d.install_date as install_date,
        max(case when p.install_date < d.install_date then p.install_date end) as previous_install_date
    from daily d
    join daily p on p.app_id = d.app_id and p.app_version = d.app_version
    group by d.app_id, d.app_version, d.install_date
),
flagged as (
    select
        d.app_id as app_id,
        d.install_date as install_date,
        d.app_version as app_version,
        d.installs as installs,
        d.inferred_installs as inferred_installs,
        v.first_install_date as version_first_install_date,
        pr.previous_install_date as previous_install_date,
        {{ days_between('pr.previous_install_date', 'd.install_date') }} as days_since_previous,
        ln.latest_version as latest_version,
        ln.latest_version_since as latest_version_since,
        case
            when v.is_fallback = 1 then 'fallback'
            when v.below_minimum = 1 then 'below_minimum'
            when ln.latest_key is not null and v.version_key < ln.latest_key and ln.latest_version_since < d.install_date
                 and (pr.previous_install_date is null
                      or {{ days_between('pr.previous_install_date', 'd.install_date') }} >= {{ var('version_reappear_days') }})
                then 'reappeared'
        end as suspect_reason
    from daily d
    join versions v on v.app_id = d.app_id and v.app_version = d.app_version
    join previous pr on pr.app_id = d.app_id and pr.app_version = d.app_version and pr.install_date = d.install_date
    left join latest_named ln on ln.app_id = d.app_id and ln.install_date = d.install_date
)
select
    app_id,
    install_date,
    app_version,
    installs,
    inferred_installs,
    version_first_install_date,
    previous_install_date,
    days_since_previous,
    latest_version,
    latest_version_since,
    suspect_reason is not null as suspect,
    suspect_reason,
    {{ refreshed_at() }} as refreshed_at
from flagged
