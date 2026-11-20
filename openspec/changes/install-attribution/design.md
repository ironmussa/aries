# Design

## Context

See `proposal.md` for the motivation. Current state:

- **Spec v0.1** is a draft. Its core events are closed sets: `properties` of a core event SHALL NOT contain keys that are not listed, and receivers validate every event against `spec/v0.1/schema/`. The collector embeds those schemas (`collector/internal/validate`, synced by `go generate ./syncschemas`), and the TypeScript SDK generates its types and validator from them (`sdk/typescript/src/generated/`).
- **Privacy precedent:** receivers remove `device.ad_id` without ad consent or outside the `general` audience. This happens in `collector/internal/ingest/ingest.go`.
- **Metrics:** `installs` already gives one row per install with its install date, and `retention` and `revenue_daily` group by app and date. No model has an acquisition dimension.
- **Android:**
  - The Aries Capacitor bridge (`bridge/capacitor/`) is not built yet. Its task 7.2 includes the Install Referrer, and its Gradle build cannot run in this cloud environment.
  - Duck vs Bread has its own native plugin (`GameTelemetryPlugin.java`) that notifies JavaScript, and already declares `com.android.installreferrer:installreferrer:2.2` without using it.
  - Its Aries integration always sends `consent.ads` `false`. In Duck vs Bread, the raw referrer and click ids will therefore always be removed; only the normalized fields will arrive.

## Goals / Non-Goals

**Goals:**
- One event shape for every attribution provider, so a metric never depends on which MMP a studio uses.
- Attribution that can arrive late, or more than once, without changing install counts or dates.
- Raw provider data kept only where advertising consent allows it, enforced by receivers and not only by producers.

**Non-Goals:**
- A reference MMP integration. The mapping for AppsFlyer and Adjust is documented, but neither SDK is added to the reference implementation or to Duck vs Bread.
- Attribution in a plain browser build. Web installs have no store referrer; `utm_*` from the landing URL can be sent with `source` `other` by the game, but the SDK does not read the URL itself.
- Changes to the ingestion protocol or the envelope.

## Decisions

**1. A new core event, not an envelope field.**
Attribution is a fact about the install, learned once and often late. Putting it in the envelope would repeat it on every event, or force producers to wait for it before sending anything.
- Alternatives:
  - An envelope field: rejected for size and timing.
  - A `custom.attribution` event: rejected, because metrics in the standard cannot rely on a custom event.
  - Extending `session_start`: rejected, because attribution often arrives after the first session.

**2. Stay in v0.1.**
v0.1 is an unreleased draft, the change is purely additive, and every event that conforms today still conforms. Moving to v0.2 would make Duck vs Bread send two versions during its shadow period, for no compatibility benefit.
- Alternative: a v0.2 bump, deferred until the first breaking change.

**3. One event per source, precedence in the metrics layer.**
The producer reports what each provider says, as is: the Play referrer and an MMP can both be present and can disagree. Choosing between them is a derived decision, so by the principle that events are facts, it belongs to the metrics layer. The precedence is `mmp`, then `play_referrer`, then `other`, then `organic`; the earliest within a source wins.
- Alternative: the producer sends only its best guess. Rejected: it loses the evidence, and changing the rule later would need new client releases.

**4. Normalized fields plus an optional raw payload.**
`network`, `campaign`, `adgroup` and `creative` (with `*_id` variants), `medium`, `touch_type`, `touch_ts` and `install_begin_ts` cover what Play UTM parameters, AppsFlyer and Adjust expose. `referrer` keeps the provider's original string, so a mapping mistake can be re-derived later. `click_id` is kept separate because it is the field most likely to identify a person.

The mapping is a table in `spec/v0.1/core-events.md`:
| Aries field | Play referrer | AppsFlyer | Adjust |
|---|---|---|---|
| `network` | `utm_source` | `media_source` | `network` |
| `campaign` | `utm_campaign` | `campaign` | `campaign` |
| `campaign_id` | — | `campaign_id` | — |
| `adgroup` | `utm_term` | `adset` | `adgroup` |
| `adgroup_id` | — | `adset_id` | — |
| `creative` | `utm_content` | `ad` | `creative` |
| `creative_id` | — | `ad_id` | — |
| `medium` | `utm_medium` | — | — |
| `click_id` | `gclid` | — | — |

An organic install is detected as:
- **Play referrer:** `utm_medium=organic`.
- **AppsFlyer:** `af_status=Organic`.
- **Adjust:** network `Organic`.

**5. Receivers remove `referrer` and `click_id` under the ad-consent rule.**
This is the same condition and the same place as `device.ad_id`: one rule, already tested, applied by the collector before storing. Producers are asked to do the same, but the receiver is the guarantee.

**6. Producer bookkeeping lives with the SDK's persisted state.**
The SDK stores which `source` and `provider` pairs it has already emitted, and any pending attribution, in its `KeyValueStore`. Pending attribution is kept until analytics consent allows sending it. The bridge reads the Install Referrer once per install, persists the response natively, and hands it to the SDK on each launch until the SDK acknowledges it. This keeps "at most once per source" true across restarts without the bridge knowing about consent.
- Alternative: the bridge decides when to send. Rejected: consent and deduplication would then be split between two layers.

**7. Metrics: an `install_attribution` model, carried by `installs`, and separate split models.**
- A staging model parses the events.
- `install_attribution` picks one row per install by the precedence above.
- `installs` gets `attribution_source`, `network` and `campaign` through a left join, with `unknown` (and `(none)` for network and campaign) where nothing matched.
- `retention_by_attribution` and `revenue_by_attribution` hold the split, grouped by the install's attribution and not by the event's day. Summed over attribution, they equal `retention` and `revenue_daily`.
- Late attribution changes the split on the next full refresh. The install date never moves, because it still comes from `installs`.
- The fixture gains installs for each source and for `unknown`, with hand-computed expected values, as for the existing models.
- *Changed during implementation:* the first plan added the three columns to `retention` and `revenue_daily` themselves. That would change their grain, so every existing per-row expectation and every consumer reading one row per cohort or day would break. Separate models keep the canonical ones unchanged. The Lightdash metrics are ratios of sums, so they work the same on the split models.

**8. Duck vs Bread reads the referrer in its own plugin.**
The Aries bridge is not built yet. Duck vs Bread already has a native plugin and the Install Referrer library, so `GameTelemetryPlugin.java` reads the referrer once, keeps the answer, and returns it from a `getInstallReferrer()` method that JavaScript calls on every launch. `aries-telemetry.js` then calls `installAttribution()`. A method rather than a notification, so an answer is not lost when JavaScript is not listening yet; the SDK drops the repeats. When the Aries bridge exists, it offers the same thing for other games.

## Risks / Trade-offs

- **The Install Referrer service is missing or times out** on some devices (no Play Store, or an old Play Store). → No event is sent, the install stays `unknown` and is never counted as organic. A retry happens on the next launch, a bounded number of times.
- **Play keeps the referrer for 90 days**, and it is empty for installs started outside a tracked link. → An empty referrer is not treated as organic. Only Play's explicit `utm_medium=organic` is.
- **The precedence rule can surprise someone comparing against an MMP dashboard** (MMPs apply their own windows and fraud rules). → It is documented with the metric. Aries reports the MMP's answer whenever one exists, because `mmp` comes first.
- **Late attribution changes historical cuts by campaign.** → Install totals and dates never change, only their split. The metric documentation states that the last few days' split is provisional.
- **Free-text campaign names fragment** (case, spaces) across networks. → Values are stored as sent. Normalizing names is left to catalogs (the existing display-name catalogs) rather than the spec.
- **`click_id` is personal data in several jurisdictions.** → It is gated like `device.ad_id`, and never used by any metric.

## Migration Plan

1. Land the spec, schema and examples, then regenerate the SDK types and validator and sync the collector's schemas. This is backward compatible: no existing event changes.
2. Deploy the collector first. It accepts the new event and applies the removal rule. Older SDKs simply never send the event.
3. Deploy the metrics changes. Installs without attribution show as `unknown`, which is the correct reading for all data collected so far.
4. Ship Duck vs Bread's referrer reading in the next shadow build.

Rollback: the event can be ignored by the metrics layer (drop the join) without touching stored data.

## Open Questions

- The exact retry limit and timeout for the Install Referrer connection on slow devices. This is tuned during the Duck vs Bread device test, and changes neither the spec nor the tasks.
