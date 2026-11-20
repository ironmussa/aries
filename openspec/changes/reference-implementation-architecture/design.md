# Design

## Context

See `proposal.md` (Why). The event contract comes from change `aries-event-spec-v0-1`. The first adopter is Duck vs Bread: an HTML5 game (plain JavaScript, custom WebGL renderer) packaged for Android with Capacitor. Its native integrations (AppLovin MAX, Google Play Billing, Google UMP, Firebase App Check) are custom Capacitor plugins written in Java. The primary dashboard users are game designers who do not write SQL and only need to view charts; no tool in v0.1 acts on the game or on campaigns.

## Goals / Non-Goals

**Goals:**
- A studio can run the whole stack locally with one command and in production with one deployment.
- Every component is replaceable because the boundaries between them (events, ingestion protocol, metric definitions) are standardized.
- Designers explore canonical metrics without SQL and without being able to change data.

**Non-Goals:**
- High availability and multi-region deployment.
- Real-time (sub-second) metrics; hourly freshness is enough for v0.1.
- Any write path from analytics back into the game.

## Architecture

```
 PHONE                         RAILWAY PROJECT (or docker-compose)
+----------------------+      +--------------------------------------------------------------+
| Duck vs Bread        |      |                                                              |
|  + Aries TS SDK      | HTTPS|  +-----------+  private  +------------+   +----------------+  |
|  + Capacitor bridge  |----->|  | collector |---------->| ClickHouse |<--| dbt job (cron) |  |
+----------------------+      |  |   (Go)    |  network  |  + volume  |   +----------------+  |
                              |  +-----------+           +-----+------+                       |
                              |                                | read-only user               |
                              |                          +-----v------+    +----------+       |
                              |                          | Lightdash  |--->| Postgres |       |
                              |                          +-----+------+    +----------+       |
                              +--------------------------------|-----------------------------+
                                                               v
                                                        game designers
```

## Decisions

### D1. Storage: ClickHouse, DuckDB and an optional BigQuery adapter
ClickHouse is the production reference: Apache 2.0, a single node handles billions of rows, and it has native `windowFunnel()` and `retention()` functions. DuckDB is the local and test engine, so `git clone` plus one command is enough to try Aries with no server. BigQuery is an optional adapter for studios already on GCP.
- *Alternatives considered:* BigQuery as the default (rejected: proprietary, and the reference stack must be self-hostable); Apache Iceberg with Parquet (deferred: needs a catalog and a query engine, which is too much for v0.1); PostgreSQL (rejected: row storage is a poor fit for analytical scans over event volumes).

### D2. SDK: TypeScript first, in layers
The first SDK targets HTML5 games because the first adopter is one. It has no runtime dependencies and targets under 15 KB gzipped.

| Layer | Responsibility |
|---|---|
| Public API | One typed function per core primitive, such as `attemptEnd({ result, score })` |
| Envelope | Builds `event_id`, `seq`, identity, `state` and `privacy`; manages sessions from lifecycle signals |
| Validation | Development mode only: reports spec violations in the console |
| Queue | Persists unsent events in IndexedDB so they survive the operating system killing the app |
| Transport | Batching, compression, retries with backoff, and a final flush when the page is hidden |

TypeScript types and validators are generated from the specification's JSON Schemas, so the SDK cannot drift from the spec. A shared conformance suite of input and expected-output vectors lets any future SDK, in any language, prove compatibility.
- *Alternative considered:* hand-written types. Rejected because divergence from the spec would only be found in production.

### D3. Native bridge for Capacitor
A Capacitor plugin in Java supplies what JavaScript in a WebView cannot: durable `install_id` and `seq` (SharedPreferences), AppLovin MAX impression-level revenue (`onAdRevenuePaid`), Google Play Billing purchases, Install Referrer, UMP consent state and the App Check token. The bridge is optional: the SDK works in a plain browser without it, with reduced fields.

- *Dependencies (decided during implementation):* the bridge's core depends only on Google's Install Referrer library. The adapters for UMP, App Check, AppLovin MAX and Play Billing take the objects the app already has (for example `AriesBridge.adRevenue(maxAd)` from the app's own MAX callback). They compile against those SDKs without packaging them, so an app is never forced to add an ad network, billing or Firebase.
- *Package:* `@aries/capacitor` (npm), Android namespace `io.github.argenisleon.aries.capacitor`, plugin name `Aries`. `createAriesBridge()` returns the `store` and `lifecycle` for `Aries.init`, and `attach(aries)` for the Install Referrer.

### D4. Collector in Go
A single static binary in a minimal container image, cheap to run and trivial to deploy. Validation uses the same JSON Schemas as the SDK, so both sides apply identical rules despite different languages. Per batch, the collector authenticates, validates each event, deduplicates by `event_id`, stamps `server_ts`, derives the country and discards the IP, enforces privacy rules, writes accepted events to ClickHouse with asynchronous inserts, and writes rejected events with their reasons to a dead-letter table.
- *Alternatives considered:* TypeScript (rejected by the project owner in favor of deployment simplicity and efficiency); Vector as the collector (rejected: it cannot enforce the spec's validation and privacy rules); a Kafka buffer (deferred until volume requires it).

### D5. Ingestion protocol is part of the standard
Standardizing the HTTP contract means any SDK works with any collector. See `specs/ingestion-protocol/spec.md`.
- *Alternative considered:* OpenTelemetry OTLP. Rejected because its data model targets server traces and logs, not player behavior, and its client SDKs are too heavy for HTML5 games.

### D6. Deployment: neutral docker-compose plus a Railway template
`docker-compose.yml` is the neutral reference that any studio can run anywhere. Duck vs Bread deploys the same images to Railway (Pro plan) as 6 services: collector (public), ClickHouse (private, on a volume), dbt (cron job), Lightdash (public, behind login), Postgres (Lightdash metadata) and S3-compatible storage (see D10). A "Deploy on Railway" template is published as a convenience; nothing in the standard depends on Railway.
- *Alternatives considered:* a single GCP VM (simpler networking but more manual operations); Cloud Run plus a VM; ClickHouse Cloud (managed but proprietary).

### D7. Metrics layer: dbt as a scheduled job
Metric logic lives in dbt models and their YAML metric definitions. One codebase compiles for ClickHouse, DuckDB and BigQuery, with built-in data tests and generated documentation. It runs hourly as a Railway cron job, not as a long-running service. The Python runtime is confined to that job.
- *Alternatives considered:* hand-written ClickHouse views (rejected: one SQL dialect per engine, no tests); SQLMesh (technically strong but with a smaller community, which matters for contributors); Dagster for orchestration (deferred: a cron job is enough for one hourly pipeline).

### D8. Visualization: Lightdash, read-only, MIT core only
Lightdash reads metrics defined in the dbt project, so designers explore canonical definitions without SQL and two designers always see the same number for the same metric. It connects to ClickHouse with a read-only user. Only the MIT-licensed core is used. Code under `packages/backend/src/ee/` requires a paid Enterprise subscription in production, so features that depend on it are excluded from the reference deployment. Aries itself ships only configuration, never Lightdash code, so the project stays Apache 2.0.
- *Alternatives considered:* Grafana (dashboards as code and alerts, but built for monitoring and less approachable for designers); Metabase (easiest for non-SQL users, but formulas would live in Metabase instead of dbt, and serialization is a paid feature); Apache Superset (too heavy: 4 services); Rill (Apache 2.0 and fast, but its own metric definitions overlap with dbt); Evidence (static reports, not exploration).

### D9. Catalogs for human-readable names
Events carry codes such as `gun_t4` or `rv_offline_x2`. Each game provides catalog files that map codes to display names, loaded by the dbt job. Names never travel in events, so renaming an item does not split historical data.

### D10. S3-compatible storage for Lightdash and backups
Found during implementation: current Lightdash versions refuse to start without S3-compatible storage for query results and exports. The reference stack uses SeaweedFS (Apache 2.0), which also stores ClickHouse backups (`BACKUP ... TO S3`). Any S3 service can replace it.
- *Alternatives considered:* MinIO (AGPL, and no longer publishes community images); a managed bucket (fine in production, but the local stack must run without cloud accounts); pinning an older Lightdash without the requirement (rejected: it would miss security fixes).

### D11. No vendor telemetry
Lightdash runs with `RUDDERSTACK_ANALYTICS_DISABLED=true`. Its CLI, used by the metrics job, sends usage analytics with no opt-out and no request timeout; the metrics image preloads a script that fails the lookup of the analytics host, so nothing is sent and runs without internet access do not stall.

## Risks / Trade-offs

- [dbt-core 1.10 no longer receives regular patches] → It is pinned because dbt-clickhouse 1.10.3, the current release, supports only that line. Upgrade both together when a newer dbt-clickhouse ships.
- [The metrics image is large (about 1.4 GB) because it bundles dbt and the Lightdash CLI] → Acceptable for a scheduled job; split the publishing step into its own image if size matters.

- [A feature designers want is in Lightdash's `ee/` code] → Review the `ee/` feature list before rollout. Because metrics live in dbt, the visualization tool can be replaced without losing definitions.
- [Lightdash is less optimized for ClickHouse than for other warehouses] → Validate dashboard performance on Duck vs Bread data during the shadow period. dbt materializes aggregated tables, so dashboards query small tables.
- [Single ClickHouse node on a Railway volume] → Enable scheduled volume backups from day one and document the restore procedure. Events can also be replayed from the collector's dead-letter and raw tables.
- [Railway egress charges grow if many tools read ClickHouse] → In v0.1, only Lightdash and dbt read it, both inside the private network.
- [Browsers cannot set custom headers or compression on beacon requests] → The protocol defines a beacon-compatible path (see `ingestion-protocol`).
- [dbt adds a Python runtime to a TypeScript and Go project] → It is confined to one scheduled job that SDK and collector contributors never touch.

## Migration Plan

1. Deploy the Railway project next to Duck vs Bread's existing Firebase and ByteBrew instrumentation.
2. Ship a game build with the Aries SDK in shadow mode.
3. Compare Aries metrics with Firebase for at least two weeks and record the differences.
4. Rollback means removing the SDK from the next build and shutting down the Railway project. The existing analytics is never removed during v0.1.

## Open Questions

- What is Duck vs Bread's current DAU? This only sizes the ClickHouse volume and Railway resources.
- Is Duck vs Bread in Google Play Families? This only changes the `audience` value the game sends.
