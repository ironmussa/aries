-- One attribution per attributed install (metrics-layer: install attribution definition).
-- Source precedence: mmp, then play_referrer, then other, then organic; within a source the
-- earliest server_ts wins (event_id breaks exact ties). Installs without any
-- install_attribution are not here: `installs` reports them as 'unknown'.
with ranked as (
    select
        *,
        row_number() over (
            partition by app_id, install_id
            order by
                case source when 'mmp' then 1 when 'play_referrer' then 2 when 'other' then 3 when 'organic' then 4 else 5 end,
                server_ts,
                event_id
        ) as n
    from {{ ref('stg_install_attributions') }}
)
select
    app_id,
    install_id,
    source as attribution_source,
    provider,
    network,
    network_app,
    campaign,
    campaign_id,
    adgroup,
    adgroup_id,
    creative,
    creative_id,
    medium,
    event_date as attribution_date,
    {{ refreshed_at() }} as refreshed_at
from ranked
where n = 1
