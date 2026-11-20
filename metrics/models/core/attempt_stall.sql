-- An install is stalled in a context (level, stage...) when its last N attempt_end events
-- there show no increase in completion (or score, when completion is absent) over its
-- best before them. N comes from game_config, or the stall_attempts variable.
with config as (
    select app_id, stall_attempts from {{ ref('game_config') }}
),
attempts as (
    select
        a.app_id, a.install_id, a.context_key,
        coalesce(a.completion, a.score) as performance,
        row_number() over (partition by a.app_id, a.install_id, a.context_key order by a.client_ts desc, a.seq desc) as recency,
        coalesce(c.stall_attempts, {{ var('stall_attempts') }}) as n
    from {{ ref('stg_attempt_ends') }} a
    left join config c on c.app_id = a.app_id
),
per_context as (
    select
        app_id, install_id, context_key, max(n) as stall_attempts,
        count(*) as attempts,
        max(case when recency <= n then performance end) as recent_best,
        max(case when recency > n then performance end) as previous_best
    from attempts
    group by app_id, install_id, context_key
)
select
    app_id, install_id, context_key, attempts, stall_attempts, previous_best, recent_best,
    coalesce(attempts > stall_attempts and recent_best <= previous_best, false) as stalled,
    {{ refreshed_at() }} as refreshed_at
from per_context
