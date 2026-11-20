# Proposal

## Why

The Aries Event Specification (change `aries-event-spec-v0-1`) defines what events look like, but a specification nobody can run does not get adopted. Studios need a reference implementation they can deploy in minutes. Two parts of it must also be standardized, not just implemented: the protocol for sending events, so any SDK works with any collector, and the canonical metric definitions, so "D1 retention" means the same thing in every game that uses Aries.

## What Changes

- Define the **ingestion protocol** as part of the standard: how producers send event batches, how receivers authenticate them, and how they report the outcome of each event.
- Define the **metrics layer** as part of the standard: the canonical metrics computed from Aries events (retention, onboarding funnel, attempt performance, ad fatigue, revenue), engine-independent results, and human-readable catalogs for game codes.
- Choose the **reference stack** for v0.1:
  - TypeScript SDK with no dependencies, plus a Capacitor native bridge for Android WebView games.
  - Collector written in Go.
  - ClickHouse for production storage, DuckDB for local development and tests, BigQuery as an optional adapter.
  - dbt for the metrics layer, run as a scheduled job.
  - Lightdash for read-only dashboards aimed at game designers.
  - A neutral `docker-compose` deployment, plus a Railway template used for Duck vs Bread.

Out of scope for v0.1:
- Any action on the game or on ad campaigns: dynamic offers, remote config, A/B rollout, campaign pausing (tools 3, 4 and 5 of the original brief).
- Predictive models (pLTV, churn risk).
- SDKs other than TypeScript, and a server-side SDK.
- On-screen coordinate heatmaps and any custom analytics application.
- Streaming infrastructure such as Kafka.

## Capabilities

### New Capabilities
- `ingestion-protocol`: The wire contract between producers and receivers: the batch endpoint, payload limits, compression, app identification and optional attestation, per-event results, and the retry behavior producers must follow for each response.
- `metrics-layer`: The canonical metric definitions derived from Aries events, the guarantee that they produce identical results on every supported engine, read-only access for visualization tools, and catalogs that map game codes to human-readable names.

### Modified Capabilities
<!-- None. This change depends on the capabilities proposed in `aries-event-spec-v0-1` but does not change their requirements. -->

## Impact

- **Depends on** `aries-event-spec-v0-1`. The protocol carries the events that change defines, and the metrics read them.
- **New components** (built through tasks, not in this proposal): TypeScript SDK, Capacitor bridge, Go collector, dbt package, Lightdash configuration, `docker-compose.yml` and a Railway template.
- **Duck vs Bread**: gains an Aries SDK integration and a Railway project with 6 services (collector, ClickHouse, dbt job, Lightdash, Postgres for Lightdash metadata, S3-compatible storage). Its existing Firebase and ByteBrew instrumentation stays in place.
- **Operating cost** for Duck vs Bread: Railway Pro plan plus usage, mainly ClickHouse storage at 0.15 USD per GB-month and backups.
