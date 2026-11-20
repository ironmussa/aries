-- Invariant (error, not a data-quality warning): every install has at most one attribution,
-- and `installs` keeps one row per install after joining it.
select app_id, install_id, count(*) as rows_per_install
from {{ ref('install_attribution') }}
group by app_id, install_id
having count(*) > 1
union all
select app_id, install_id, count(*) as rows_per_install
from {{ ref('installs') }}
group by app_id, install_id
having count(*) > 1
