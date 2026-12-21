-- Dn retention per install cohort and the app version it was installed with (installs.app_version):
-- the same definition as retention, split by version so releases can be compared. No value until
-- day n has ended.
with cohort_days as (
    select i.app_id, i.install_id, i.install_date, i.app_version, d.day_n, {{ add_days('i.install_date', 'd.day_n') }} as target_date
    from {{ ref('installs') }} i
    cross join {{ ref('retention_days') }} d
),
activity as (
    select distinct app_id, install_id, event_date, 1 as hit
    from {{ ref('stg_session_starts') }}
),
joined as (
    select c.app_id, c.install_date, c.app_version, c.day_n, c.target_date, coalesce(a.hit, 0) as retained
    from cohort_days c
    left join activity a
        on a.app_id = c.app_id and a.install_id = c.install_id and a.event_date = c.target_date
)
select
    app_id,
    install_date as cohort_date,
    app_version,
    day_n,
    count(*) as cohort_size,
    case when max(target_date) < {{ as_of_date() }} then sum(retained) end as retained_installs,
    case when max(target_date) < {{ as_of_date() }} then sum(retained) / count(*) end as retention,
    {{ refreshed_at() }} as refreshed_at
from joined
group by app_id, install_date, app_version, day_n
