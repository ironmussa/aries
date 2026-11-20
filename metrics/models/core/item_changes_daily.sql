-- Items gained and consumed per day, with display names from the catalog.
select
    i.app_id as app_id,
    i.event_date as activity_date,
    i.item_id as item_id,
    coalesce(c.display_name, i.item_id) as item_name,
    i.item_type as item_type,
    i.direction as direction,
    sum(i.quantity) as quantity,
    {{ refreshed_at() }} as refreshed_at
from {{ ref('stg_item_changes') }} i
left join {{ ref('catalog') }} c on c.app_id = i.app_id and c.kind = 'item' and c.code = i.item_id
group by i.app_id, i.event_date, i.item_id, coalesce(c.display_name, i.item_id), i.item_type, i.direction
