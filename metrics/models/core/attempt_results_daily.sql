-- Attempt result distribution: attempts with each result / all attempts that day.
with by_result as (
    select app_id, event_date, result, count(*) as attempts
    from {{ ref('stg_attempt_ends') }}
    group by app_id, event_date, result
),
totals as (
    select app_id, event_date, sum(attempts) as total
    from by_result
    group by app_id, event_date
)
select
    b.app_id as app_id,
    b.event_date as activity_date,
    b.result as result,
    b.attempts as attempts,
    b.attempts / t.total as share,
    {{ refreshed_at() }} as refreshed_at
from by_result b
join totals t on t.app_id = b.app_id and t.event_date = b.event_date
