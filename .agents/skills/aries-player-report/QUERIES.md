# Queries for the player report

Replace `APP` with the app_id. Every query is for `query_metrics` (database `aries_metrics`, ClickHouse SQL). Add a `cohort_date` / `activity_date` filter when the report covers a window. Name every alias differently from the table's columns (`n_wins`, not `wins`): in ClickHouse an alias shadows the column and the query fails.

## Retention and sessions

```sql
select cohort_date, day_n, cohort_size, retained_installs, retention  -- D1/D3/D7 by cohort, empty retained_installs = day not ended
from aries_metrics.retention where app_id = 'APP' and day_n in (1, 3, 7) order by cohort_date, day_n;

select activity_date, sessions, users, sessions_per_user, median_session_ms / 1000 as median_session_s
from aries_metrics.sessions_daily where app_id = 'APP' order by activity_date;
```

## Play time reached

```sql
select minutes,  -- rates over cohorts whose day has ended only
       sum(cohort_size) as cohort, sum(reached_first_session) / sum(cohort_size) as first_session,
       sum(reached_d0) / sumIf(cohort_size, reached_d0 is not null) as by_d0,
       sum(reached_d1) / sumIf(cohort_size, reached_d1 is not null) as by_d1
from aries_metrics.playtime_reach where app_id = 'APP' group by minutes order by minutes;

select cohort_date, any(cohort_size) as cohort, any(median_first_session_minutes) as first_session_min,
       any(median_d0_minutes) as d0_min, any(median_d1_minutes) as d1_min
from aries_metrics.playtime_reach where app_id = 'APP' group by cohort_date order by cohort_date;
```

## Start-up and first session

```sql
select first_session_length, consent_at_open, ever_consented, furthest_step,  -- why installs never reach game ready: first-session length x consent x furthest journey step
       sum(installs) as n_installs, sumIf(installs, returned) as n_returned
from aries_metrics.first_session_diagnostics where app_id = 'APP'
group by first_session_length, consent_at_open, ever_consented, furthest_step
order by first_session_length, furthest_step;

select device_model, country, app_version, sum(installs) as n_installs, sumIf(installs, returned) as n_returned  -- where very short first sessions with no progress concentrate (device, country, version)
from aries_metrics.first_session_diagnostics
where app_id = 'APP' and first_session_length = '1 under 20 s' and coalesce(furthest_step, 0) = 0
group by device_model, country, app_version order by n_installs desc limit 20;

select app_version, attribution_source, network, sum(installs) as n_installs,  -- very short first sessions with no progress by version and acquisition network: a release or a change in traffic mix?
       sumIf(installs, first_session_length = '1 under 20 s' and coalesce(furthest_step, 0) = 0) as n_quick_exits,
       n_quick_exits / n_installs as quick_exit_share
from aries_metrics.first_session_diagnostics where app_id = 'APP'
group by app_version, attribution_source, network order by app_version, n_installs desc;

select app_version, error_code, stage, reason, sum(errors) as n_errors, sum(first_session_players) as first_session  -- errors the game reported (game_config.error_event), boot.* are start-up failures
from aries_metrics.startup_errors_daily where app_id = 'APP'
group by app_version, error_code, stage, reason order by n_errors desc limit 20;

select app_version, sum(boot_loads) as loads, avg(median_boot_ms) as boot_ms_p50, max(p90_boot_ms) as boot_ms_p90,  -- boot time and frame rate (tech module)
       sum(performance_windows) as windows, avg(median_fps) as fps_p50, sum(stutter_windows) / sum(performance_windows) as stutter_share
from aries_metrics.tech_daily where app_id = 'APP' group by app_version order by app_version;

select device_model, os_version, sum(performance_windows) as windows, sum(stutter_windows) as stutter,  -- where stutter concentrates
       sum(stutter_windows) / sum(performance_windows) as stutter_share
from aries_metrics.tech_by_device where app_id = 'APP'
group by device_model, os_version order by windows desc limit 20;

select scene, mode, sum(performance_windows) as windows, sum(stutter_windows) / sum(performance_windows) as stutter_share
from aries_metrics.tech_by_device where app_id = 'APP'  -- '(none)': the game sends no context.scene / context.mode
group by scene, mode order by windows desc limit 20;
```

Errors before analytics consent never arrive: an install at step 0 that leaves in under 20 s with no error is still a start-up suspect, not a clean exit. Long first sessions without consent are players whose gameplay Aries cannot see, not drop-offs. A device model's stutter share means little next to few windows: quote the count. Empty `startup_errors_daily` or `tech_daily` means `game_config.error_event` is not set or the game does not send the `tech` module: *Qué falta medir*.

## Onboarding and opening loop

```sql
select step_index, step_name, sum(installs_reached) as reached, sum(cohort_size) as cohort
from aries_metrics.onboarding_funnel where app_id = 'APP' group by step_index, step_name order by step_index;

select funnel_id, step_index, step_name, follow_on, sum(installs_reached) as reached, sum(cohort_size) as cohort,
       sum(installs_reached) / sum(previous_reached) as step_conversion,
       avg(median_seconds_from_previous) as median_s_from_previous
from aries_metrics.journey_funnel where app_id = 'APP'
group by funnel_id, step_index, step_name, follow_on order by funnel_id, step_index;

select step_name, sum(cohort_size) as cohort, sum(reached_first_session) as first_session,
       sum(reached_d1) / sumIf(cohort_size, reached_d1 is not null) as by_d1
from aries_metrics.journey_follow_on where app_id = 'APP' group by step_name;

select furthest_step_index, furthest_step_name, sum(cohort_size) as cohort, sum(retained_installs) as retained,  -- D1 by the furthest opening-loop step reached in the first session
       sum(retained_installs) / sumIf(cohort_size, retained_installs is not null) as d1
from aries_metrics.journey_retention where app_id = 'APP' and day_n = 1
group by furthest_step_index, furthest_step_name order by furthest_step_index;
```

## Difficulty and recovery

```sql
select encounter, sum(attempts) as n_attempts, sum(players) as n_players, sum(wins) as n_wins, sum(timeouts) as n_timeouts,  -- summed over segments: each attempt has exactly one segment ('(all)' when no segment_key is set)
       sum(quits) as n_quits, sum(first_attempts) as n_first, sum(first_attempt_wins) / sum(first_attempts) as first_attempt_clear,
       sum(wins) / sum(attempts) as clear_per_attempt,
       avg(median_completion_at_timeout) as completion_at_timeout
from aries_metrics.encounter_pacing_daily where app_id = 'APP'
group by encounter having sum(attempts) >= 20 order by first_attempt_clear;

select encounter, segment, sum(attempts) as n_attempts, sum(first_attempt_wins) / sum(first_attempts) as first_attempt_clear  -- the same encounters split by game_config.segment_key (for example equipped weapons)
from aries_metrics.encounter_pacing_daily where app_id = 'APP' and segment != '(all)'
group by encounter, segment having sum(attempts) >= 20 order by encounter, segment;

select encounter, sum(failed_installs) as failed, sum(retried_installs) as retried, sum(recovered_installs) as recovered,
       sum(recovered_installs) / sum(failed_installs) as recovery_rate,
       avg(median_attempts_to_recover) as attempts_to_recover, avg(median_minutes_to_recover) as minutes_to_recover,
       avg(median_retries_without_recovery) as retries_before_giving_up
from aries_metrics.encounter_recovery where app_id = 'APP'
group by encounter having sum(failed_installs) >= 10 order by failed desc;

select context_key, installs, stalled_installs, stalled_share
from aries_metrics.stall_summary where app_id = 'APP' and installs >= 20 order by stalled_share desc limit 15;

select encounter, sum(all_first_attempts) as n_first_any, sum(excluded_first_attempts) as n_first_excluded,  -- first attempts left out by game_config.pacing_exclude
       sum(excluded_first_attempts) / sum(all_first_attempts) as excluded_first_share, sum(excluded_attempts) as n_excluded
from aries_metrics.encounter_by_version where app_id = 'APP'
group by encounter having sum(excluded_attempts) > 0 order by excluded_first_share desc limit 20;
```

`n_players` sums daily distinct players, so a player active on two days counts twice: quote `n_first` (installs with a first attempt) as the player count. If every `segment` is `(all)`, the game has no `segment_key` configured: a *Qué falta medir* item. When segments exist, compare first-attempt clear across them for the same encounter: a large gap says what players lack.

Flag every encounter whose `excluded_first_share` is above 0.5 (with `n_first_any` ≥ 3; the dbt test `dq_first_attempts_excluded` warns on the same rule): its first-attempt clear rests on the few installs left, so do not call it a wall. Report it under *Qué falta medir* as a game that marks real first rounds as excluded (for example `resumed=true` on every first try), naming the encounter and the share.

## Ads

```sql
select placement, format, sum(offers_accepted) as accepted, sum(displays) as n_displays, sum(failures) as n_failures,
       sum(impressions) as impressions, sum(viewers) as viewers,
       sum(rewards_verified) as verified, sum(rewards_granted) as granted,
       sum(exited_60s) as exited_60s, sum(stayed_60s) as stayed_60s, sum(unknown_follow_up) as unknown
from aries_metrics.ad_placement_funnel_daily where app_id = 'APP' group by placement, format order by impressions desc;

select k, sum(players) as n_players, sum(churned_players) / sum(players) as churn_next_day
from aries_metrics.ad_fatigue where app_id = 'APP' group by k order by k;

select placement, format, failure_reason, error_code, sum(failures) as n_failures  -- why accepted offers did not become displays (game_config.ad_failure_event)
from aries_metrics.ad_failures_daily where app_id = 'APP'
group by placement, format, failure_reason, error_code order by n_failures desc limit 20;

select country, device_model, uniqExact(player_key) as players, sum(requests) as n_requests,  -- where failures concentrate; read rates next to n_requests
       sum(unreachable_failures) as unreachable, sum(unreachable_failures) / nullIf(sum(requests), 0) as unreachable_rate
from aries_metrics.ad_failures_by_player_daily where app_id = 'APP' and format = 'rewarded'
group by country, device_model order by unreachable desc limit 20;
```

Read the ad funnel in order: accepted → displays → paid impressions → verified rewards → granted. Offers without displays are an availability problem (see the failure reasons); displays without paid impressions are a reporting gap (the revenue callback), not lost ads. With `displays` all 0 the game does not send `ad_show_event`: compare offers with impressions only, and say the gap cannot be split.

## Economy and monetization

```sql
select currency_name, direction, reason, sum(amount) as amount, sum(players) as player_days
from aries_metrics.economy_flows_daily where app_id = 'APP'
group by currency_name, direction, reason order by currency_name, direction, amount desc;

select r.activity_date, any(s.users) as n_users, sum(r.ad_revenue) as ad_rev, sum(r.purchase_revenue) as purchase_rev,  -- revenue_daily is split by app_version: sum its revenue, take DAU from sessions_daily
       (sum(r.ad_revenue) + sum(r.purchase_revenue)) / any(s.users) as arpdau_all, sum(r.payers) as payer_version_days
from aries_metrics.revenue_daily r
left join aries_metrics.sessions_daily s on s.app_id = r.app_id and s.activity_date = r.activity_date
where r.app_id = 'APP' group by r.activity_date order by r.activity_date;

select day_n, sum(cohort_size) as cohort, sum(ad_revenue + purchase_revenue) / sum(cohort_size) as rev_per_install
from aries_metrics.cohort_revenue where app_id = 'APP' and ad_revenue is not null group by day_n order by day_n;

select offer_id, sum(viewers) as viewers, sum(buyers) as buyers, sum(revenue_usd) as revenue
from aries_metrics.offer_conversion_daily where app_id = 'APP' group by offer_id order by viewers desc;
```

## Acquisition

```sql
select attribution_source, network, campaign, creative, sum(installs) as n_installs,
       sum(retained_d1) / sumIf(installs, retained_d1 is not null) as d1, sum(revenue_d7) as rev_d7
from aries_metrics.acquisition_cohorts where app_id = 'APP'
group by attribution_source, network, campaign, creative order by n_installs desc;

select network, campaign, sum(spend_usd) as spend, sum(network_installs) as installs_network,
       sum(attributed_installs) as installs_attributed, sum(spend_usd) / sum(network_installs) as cpi,
       sum(revenue_d7) / sum(spend_usd) as roas_d7
from aries_metrics.acquisition_spend_daily where app_id = 'APP' group by network, campaign;

select * from (  -- installs per day as the network reports them and as Aries attributes them
  select 'network' as side, spend_date as day, network as net, toInt64(sum(network_installs)) as n_installs
  from aries_metrics.acquisition_spend_daily where app_id = 'APP' group by spend_date, network
  union all
  select 'aries' as side, cohort_date as day, network as net, toInt64(sum(installs)) as n_installs
  from aries_metrics.acquisition_cohorts where app_id = 'APP' group by cohort_date, network
) order by day, side, net;
```

```sql
select app_version, status, has_campaign, attribution_source, sum(installs) as n_installs, sum(lookups) as n_lookups  -- why installs are unknown: the game's last attribution-lookup status (game_config.attribution_status_event)
from aries_metrics.attribution_status where app_id = 'APP'
group by app_version, status, has_campaign, attribution_source order by n_installs desc;
```

The two sides name networks differently (the spend file uses the ad network, Aries the attribution's network, often a referrer domain): map each Aries network to its ad network before comparing; the same mismatch is why `attributed_installs` stays 0. A network reporting many more installs than Aries attributes to it on the same day is lost attribution (read `attribution_status`) or installs that never opened the game; a gap that opens on one day points to a release or a consent change.

All installs `unknown` means the game sends no `install_attribution`; `attribution_status` says why (`empty`, `timeout`, `(none)` = no report, usually no consent). No rows in `acquisition_spend_daily` means no spend file was loaded (`ARIES_AD_SPEND_CSV`). Both go to *Qué falta medir*.

## Releases

```sql
select app_version, sum(cohort_size) as cohort, sum(retained_installs) as retained,  -- D1 by the version each install started with
       sum(retained_installs) / sumIf(cohort_size, retained_installs is not null) as d1
from aries_metrics.retention_by_version where app_id = 'APP' and day_n = 1 group by app_version order by app_version;

select app_version, step_index, step_name, sum(installs_reached) / sum(cohort_size) as reached_share, sum(cohort_size) as cohort  -- opening loop by version
from aries_metrics.journey_by_version where app_id = 'APP' group by app_version, step_index, step_name order by step_index, app_version;

select encounter, app_version, sum(attempts) as n_attempts, sum(first_attempts) as n_first,  -- difficulty walls by version
       sum(first_attempt_wins) / sum(first_attempts) as first_attempt_clear
from aries_metrics.encounter_by_version where app_id = 'APP'
group by encounter, app_version having sum(attempts) >= 20 order by encounter, app_version;

select funnel_id, attribution_source, network, app_version, sum(cohort_size) as cohort, sum(goal_reached) as n_goal,  -- opening loop by network and version: compare versions inside each network
       sum(goal_reached) / sum(cohort_size) as goal_rate
from aries_metrics.journey_by_attribution where app_id = 'APP'
group by funnel_id, attribution_source, network, app_version order by funnel_id, attribution_source, network, app_version;
```

Compare versions only over cohorts whose day has ended, and give each version's `n`: a new release has few, recent installs.

## Data quality

```sql
select activity_date, app_version, received_events, missing_events, loss_rate
from aries_metrics.event_loss_daily where app_id = 'APP' order by activity_date;

select event_name, app_version, reason, detail, sum(rejected) as n_rejected  -- which events the collector rejects and why (last 30 days)
from aries_metrics.rejections_daily where app_id = 'APP'
group by event_name, app_version, reason, detail order by n_rejected desc limit 20;
```
