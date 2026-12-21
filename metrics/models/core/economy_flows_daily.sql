-- Virtual currency earned (gain) and spent (spend) per currency, reason and UTC day: the
-- sources and sinks of the game economy, with display names from the catalog. Amounts are
-- gross: earned and spent are never netted. This is gameplay telemetry, not a ledger.
select
    x.app_id as app_id,
    x.event_date as activity_date,
    x.app_version as app_version,
    x.currency_id as currency_id,
    coalesce(c.display_name, x.currency_id) as currency_name,
    x.direction as direction,
    coalesce(x.reason, 'unknown') as reason,
    sum(x.amount) as amount,
    count(*) as changes,
    count(distinct x.install_id) as players,
    {{ refreshed_at() }} as refreshed_at
from {{ ref('stg_currency_changes') }} x
left join {{ ref('catalog') }} c on c.app_id = x.app_id and c.kind = 'currency' and c.code = x.currency_id
group by x.app_id, x.event_date, x.app_version, x.currency_id, coalesce(c.display_name, x.currency_id), x.direction, coalesce(x.reason, 'unknown')
