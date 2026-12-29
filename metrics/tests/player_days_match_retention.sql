-- Summed over countries, player_days gives the same installs and D1 returns as `retention`.
with by_country as (
    select app_id, sum(case when is_new then 1 else 0 end) as installs, sum(coalesce(d1_retained, 0)) as returned
    from {{ ref('player_days') }}
    group by app_id
),
official as (
    select app_id, sum(cohort_size) as installs, sum(coalesce(retained_installs, 0)) as returned
    from {{ ref('retention') }}
    where day_n = 1
    group by app_id
)
select o.app_id
from official o
left join by_country c on c.app_id = o.app_id
where o.installs <> coalesce(c.installs, 0) or o.returned <> coalesce(c.returned, 0)
