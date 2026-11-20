# Proposal

## Why

User acquisition decisions need retention, revenue and predicted LTV **per campaign**, but Aries has no way to record where an install came from. The Android bridge already plans to read the Google Play Install Referrer (task 7.2 of `reference-implementation-architecture`), yet the spec defines no event or field to carry it, so the data would have nowhere to go. Adding it now, while v0.1 is still a draft and only Duck vs Bread sends events (in shadow mode), avoids a breaking change later.

Aries stays out of the MMP business: it records the acquisition facts that the game can observe and joins them to its own metrics. Matching ad touches to installs, attribution windows and postbacks to ad networks remain the job of the store referrer or of an MMP (AppsFlyer, Adjust, Singular, Branch).

## What Changes

- New core primitive **acquisition** with one event, `install_attribution`. It records the source of an install as reported by one provider:
  - `play_referrer`: the store's install referrer.
  - `mmp`: an MMP's conversion data.
  - `organic`.
  - `other`, with a required `source_detail`.

  It carries normalized fields for network, campaign, ad group and creative (names and ids), the medium, the touch type and timestamps. When there is advertising consent, it also carries the provider's raw payload.
- An install MAY send one `install_attribution` per source, sent when the data becomes available. This can be after the first session, or when consent is granted later.
- Privacy:
  - `install_attribution` is not consent-exempt.
  - The raw referrer and any click identifier (for example `gclid`) are kept only with `consent.ads` `true` and `audience` `general`. Receivers remove them otherwise, as they already do with `device.ad_id`.
- MMP-neutral mapping: a documented translation of the Play Install Referrer (UTM parameters) and of AppsFlyer and Adjust conversion data into the same fields, so that switching MMPs does not change the metrics.
- Metrics layer:
  - A per-install attribution dimension that picks one source by a fixed precedence, so installs, retention and revenue can be cut by source, network and campaign.
  - Installs without any `install_attribution` are counted as `unknown`, never as organic.
- Reference implementation:
  - The Capacitor bridge reads the Install Referrer once and keeps the result.
  - The TypeScript SDK gets an `installAttribution()` method and sends the event automatically from the bridge.
  - The collector and the dbt package support the new event.
  - Duck vs Bread sends it from its existing native plugin.
- The spec stays at v0.1. This is an additive change to an unreleased draft: no event that conforms today stops conforming.

## Capabilities

### New Capabilities

None. The event belongs to the existing core events, and its metrics to the existing metrics layer.

### Modified Capabilities

- `core-events`:
  - "Core primitive set" goes from 8 to 9 primitives, adding acquisition (`install_attribution`).
  - New requirements: the `install_attribution` event, its source vocabulary and when to send it, and the privacy handling of raw referrer data and click identifiers.
- `metrics-layer`:
  - "Canonical metric set" adds installs, retention and revenue by acquisition source, network and campaign.
  - New requirement: the per-install attribution definition, covering source precedence and `unknown` for installs with no attribution.

Both capabilities are introduced by the in-progress changes `aries-event-spec-v0-1` (`core-events`) and `reference-implementation-architecture` (`metrics-layer`). Archive those before this one.

## Impact

- **Spec** (`spec/v0.1/`):
  - New `schema/events/install_attribution.json`.
  - Updates to `core-events.md`, `glossary.md` and `genre-matrix.md`.
  - New valid and invalid examples and conformance vectors.
- **TypeScript SDK**: regenerated types and validator, and a new `installAttribution()` method. The bridge integration sends the event once per source and install.
- **Capacitor bridge**: the Google Play Install Referrer library (`com.android.installreferrer:installreferrer`), plus persistence of the referrer result. The Android build is still blocked in this cloud environment (`dl.google.com`), so it is built and tested on a developer machine.
- **Collector**: schema sync, and removal of the raw referrer and click ids without ad consent. No change to the ingestion protocol.
- **Metrics (dbt)**:
  - New staging model and `install_attribution` dimension.
  - Updated `installs`, `retention` and `revenue_daily` models, plus a new chart in the starter dashboard.
  - Extended cross-engine fixture.
- **Duck vs Bread** (`67Bits/GZ-10-26`, branch `aries-shadow`): reads the Install Referrer in `GameTelemetryPlugin.java` and maps it in `aries-telemetry.js`. Changes there need the project's approval before writing.
- **Out of scope**:
  - Matching ad touches to installs, attribution windows, fraud detection, SKAdNetwork and AdAttributionKit (iOS), and postbacks to ad networks.
  - Ad spend ingestion and ROAS. Those need cost data from the ad networks and are a separate change.
