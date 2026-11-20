-- Impressions and revenue by placement, with display names from the catalog.
select
    a.app_id as app_id,
    a.event_date as activity_date,
    a.placement as placement,
    coalesce(c.display_name, a.placement) as placement_name,
    a.format as format,
    count(*) as impressions,
    sum(coalesce(a.revenue, 0)) as ad_revenue,
    {{ refreshed_at() }} as refreshed_at
from {{ ref('stg_ad_impressions') }} a
left join {{ ref('catalog') }} c on c.app_id = a.app_id and c.kind = 'placement' and c.code = a.placement
group by a.app_id, a.event_date, a.placement, coalesce(c.display_name, a.placement), a.format
