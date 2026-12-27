-- Telemetry gaps: on each day with ad spend loaded, the installs Aries saw against the installs the
-- ad networks report. Aries counts every new install (paid and organic), so on a healthy day it
-- sees at least as many as the networks. Far fewer means installs are not reaching Aries: a build
-- without the native plugin, an SDK that does not start, a missing app key.
-- Install ratio = Aries installs / network-reported installs. A finished day is a telemetry gap
-- when the ratio is below the game's threshold (game_config.telemetry_gap_ratio, or the
-- telemetry_gap_ratio variable, default 0.5) and the networks report at least
-- telemetry_gap_min_installs installs. Days without spend loaded have no row: nothing to compare.
with config as (
    select app_id, telemetry_gap_ratio from {{ ref('game_config') }}
),
days as (
    select
        b.app_id as app_id, b.spend_date as spend_date, b.spend_usd as spend_usd,
        b.network_installs as network_installs, b.installs as installs,
        {{ safe_div('b.installs', 'b.network_installs') }} as install_ratio,
        coalesce(c.telemetry_gap_ratio, {{ var('telemetry_gap_ratio') }}) as gap_threshold
    from {{ ref('acquisition_blended_daily') }} b
    left join config c on c.app_id = b.app_id
),
judged as (
    select
        app_id, spend_date, spend_usd, network_installs, installs, install_ratio, gap_threshold,
        case
            when spend_date >= {{ as_of_date() }} then 'day_not_finished'
            when network_installs is null or network_installs = 0 then 'no_network_installs'
            when network_installs < {{ var('telemetry_gap_min_installs') }} then 'too_few_installs'
            when install_ratio < gap_threshold then 'gap'
            else 'ok'
        end as gap_status
    from days
)
select
    app_id, spend_date, spend_usd, network_installs, installs,
    -- Not greatest(): DuckDB skips NULLs there, ClickHouse returns NULL.
    case when network_installs > installs then network_installs - installs when network_installs is not null then 0 end as missing_installs,
    install_ratio, gap_threshold, gap_status,
    gap_status = 'gap' as telemetry_gap,
    {{ refreshed_at() }} as refreshed_at
from judged
