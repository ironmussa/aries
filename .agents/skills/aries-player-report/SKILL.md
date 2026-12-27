---
name: aries-player-report
description: Write a player behavior report for a game from its Aries metrics (MCP server `aries`): where new players drop off, difficulty walls, recovery after failure, play time, ads, retention, revenue and acquisition, with prioritized fixes and the telemetry still missing. Use when asked for a player behavior report, a game health or retention diagnosis, or "why are players leaving".
---

# Aries player behavior report

A **diagnosis** of one game, built only from the `aries` MCP tools: every finding is a number with its count, its dates and the table it came from. The MCP server's own instructions (UTC days, empty is not 0, ratios of sums, `unknown` is not organic) apply throughout.

## 1. Scope

1. `list_apps`: pick the `app_id` (ask if several match) and the window. Default: every install day available, with the last cohort whose D1 has ended named explicitly.
2. `live_events` for the app: note the `app_version` values (a single placeholder such as `0.1.0` means version comparisons are impossible) and any rejections by reason; `rejections_daily` names the event and the validation detail.
3. Note `refreshed_at` of one table, so the report says how fresh it is.
4. Find the **previous report** of the same `app_id`: in this conversation, a file the user names, or a report file in the working directory (ask when unsure). Note its install days, versions and headline numbers.

Done when the report header can state: game, install days, cohorts with D1 ended, versions seen, data freshness, and the previous report's date (or "primer informe").

## 2. Gather

Run every query in [QUERIES.md](QUERIES.md), section by section, with `query_metrics`. Done when **every section** has either its numbers (with the count behind each rate) or the line "sin datos" plus the reason (table empty, event not sent, config missing). A section with no data is a finding for *Qué falta medir*, never a silent omission.

## 3. Diagnose

For each curve, find the **cliff**: the largest drop between neighbouring steps, minutes or encounters. Then corroborate each cliff with a second table before calling it a problem:

- A difficulty wall shows in three places: low first-attempt clear in `encounter_pacing_daily`, low recovery in `encounter_recovery`, and stalled installs in `stall_summary`. One signal alone is a lead, not a verdict.
- An onboarding loss shows in `onboarding_funnel`, the opening loop in `journey_funnel`, and lower D1 for the installs that stopped there in `journey_retention`.
- An ad problem shows as `exited_60s` after impressions (`ad_placement_funnel_daily`) and a jump in `ad_fatigue`; without both, say ads are not shown to cause the loss. An ad **availability** problem shows as offers without displays plus failure reasons in `ad_failures_daily`; offers without paid impressions but with displays is a reporting gap, not lost ads.
- A start-up loss (installs that never reach game ready) shows in `first_session_diagnostics`: step 0 with a first session under 20 s and no return. Split the rest before counting them as drop-offs: installs that progressed or played minutes without analytics consent are measurement gaps. Corroborate with `startup_errors_daily` (only errors after consent arrive) and by device or country. When a version's quick exits rise, split them by `network` before blaming the release: a new traffic mix can explain it (`unknown` is unattributed, not organic).
- A release effect shows in `retention_by_version`, `journey_by_version` and `encounter_by_version` together, over cohorts whose day has ended, and holds inside each network (`journey_by_attribution`).
- A change since the previous report: recompute each of its headline numbers with the same definition and window rule. Name the responsible version only when the release tables show the change inside each network; otherwise label it a mix or window change.

Label every cause as **hypothesis** unless the data isolates it. Aries sees events, never the game's code: when the user has the game's source, check mechanics there and cite the file.

Done when every cliff carries: the numbers, the corroborating table (or "sin corroborar"), and a hypothesis.

## 4. Write

Follow [TEMPLATE.md](TEMPLATE.md), in the user's language. Lead with the two or three cliffs that cost the most players; order the priorities by players affected. Deliver the report in the chat; write it to a file only when asked.

Done when every number in the report traces to a query of step 2, and every "sin datos" section appears in *Qué falta medir* with the event or config that would fill it.

## Pitfalls

- **Unfinished days.** D0/D1 columns (`retention`, `journey_follow_on`, `playtime_reach`) are empty for cohorts whose day has not ended. Divide only over cohorts where the numerator is not empty; summing `cohort_size` over all cohorts understates the rate.
- **Follow-on steps** in `journey_funnel` (`follow_on` true) are shares of the whole cohort in the first session, not of the previous step. Use `journey_follow_on` for the same milestone by D0/D1.
- **Onboarding steps can be optional** (shown only to some players): a low share on one step between two high ones is a branch, not a loss.
- **Excluded first attempts.** Attempts matching `game_config.pacing_exclude` (sweeps, resumed rounds) leave pacing. If a game marks real first rounds that way, most first attempts of an encounter vanish and first-attempt clear looks like a wall that is not there. Before calling an encounter hard, check its `excluded_first_share` (Difficulty query in QUERIES.md); above 50%, say the rate is not reliable and flag the encounter.
- **First-attempt clear vs clear/start.** Other tools report wins / starts; Aries' first-attempt clear is stricter. Name which one you quote when comparing.
- **Play time** of a session that never closed comes from its last `session_pause`. On SDK versions that do not send it, it is estimated (start to last event, `estimated` = 1): a lower bound. Compare play time across versions with that in mind.
- **`revenue_daily.dau` is split by `app_version`**: a player active in two versions on one day counts in both, so summing it inflates DAU and deflates ARPDAU. Take DAU from `sessions_daily.users` and sum only the revenue from `revenue_daily`.
- **Channel mix.** Each version arrives with its own mix of networks, so a blended rate moves when traffic shifts to a weaker network with no change in the game. Compare versions inside each network, and call a version worse only when it is worse inside the networks both versions share.
- **Small samples.** Give `n` beside every rate; below 30, say the rate is indicative only.
