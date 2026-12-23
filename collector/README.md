# Aries collector

The reference Aries receiver, written in Go. It implements `POST /v1/batch` from the [ingestion protocol](../openspec/changes/reference-implementation-architecture/specs/ingestion-protocol/spec.md), validates every event against the [JSON Schemas](../spec/v0.1/schema/), enforces the privacy rules and writes events to ClickHouse. It ships as a single static binary in a container image of about 17 MB.

## What it does with each batch

1. **Authenticates** the app key (`X-Aries-App-Key` header, or `app_key` query parameter for beacons) and, for apps that require it, verifies the attestation token (Firebase App Check).
2. **Checks limits:** at most 500 events and 1 MB uncompressed (`413` otherwise). Accepts gzip and plain bodies, including `text/plain` beacon bodies.
3. **Validates each event** and rejects it with a protocol reason: `unsupported_version`, `invalid_event_id`, `oversized`, `unknown_property`, `schema_violation`, `app_mismatch` or `consent_not_granted`. An event whose `time.client_ts` is more than 3 years from the collector's clock is a `schema_violation`: events are partitioned by that month, and ClickHouse refuses inserts that touch more than 100 partitions. Valid events in the same batch are still stored.
4. **Deduplicates** by `event_id`, within the batch and against stored events.
5. **Enriches and protects:** sets `time.server_ts`, derives `geo.country` from the connection (the IP address is never stored or logged), and removes `device.ad_id` when ad consent is missing or the audience is not `general`.
6. **Stores** accepted events in `aries.events` and rejected ones in `aries.rejected_events` (kept 30 days). Rejected events follow the same consent rules: without analytics consent only the reason is recorded, and the advertising id and raw attribution are left out unless they may be kept.
7. **Answers** `200` with `accepted`, `duplicates` and the `rejected` list. If ClickHouse is unavailable it answers `503` with `Retry-After`, so producers retry.

## Configuration

All settings are environment variables.

| Variable | Default | Description |
|---|---|---|
| `ARIES_CLICKHOUSE_URL` | required | ClickHouse HTTP endpoint, such as `http://clickhouse:8123` |
| `ARIES_CLICKHOUSE_USER`, `ARIES_CLICKHOUSE_PASSWORD` | `default`, empty | ClickHouse credentials |
| `ARIES_APPS` or `ARIES_APPS_FILE` | required | JSON array of registered apps (below), inline or as a file path |
| `ARIES_LISTEN_ADDR` | `:$PORT`, else `:8080` | Listen address |
| `ARIES_AUTO_MIGRATE` | `true` | Apply migrations at startup. Set to `false` when the collector's user cannot run DDL, and run `collector migrate` with an admin user instead. |
| `ARIES_GEOIP_DB` | none | Path to a MaxMind-format country database, such as the free [DB-IP IP to Country Lite](https://db-ip.com/db/download/ip-to-country-lite) (CC BY 4.0). The Docker image includes it at `/geoip/country.mmdb` (IP geolocation by [DB-IP](https://db-ip.com)) |
| `ARIES_TRUST_FORWARDED_FOR` | `false` | Use the first `X-Forwarded-For` address for the country lookup. Enable only behind a proxy you control (Railway, a load balancer). |
| `ARIES_GEO_HEADER` | none | Trust a country header set by an edge proxy, such as `CF-IPCountry` |
| `ARIES_META_INSTALL_REFERRER_KEYS` | none | **Secret.** The apps' Meta Install Referrer decryption keys, `app_id=<64 hex>` comma-separated (Meta App Dashboard → Settings → Basic → Android → *Install Referrer Decryption Key*). With a key, an `install_attribution` whose `referrer` carries Meta's encrypted `utm_content` (AES-256-GCM) gets its `campaign`, `adgroup` and `creative` and their ids from it: Meta's campaign, ad set and ad. This happens before the raw referrer is removed without ad consent. Nothing else from the payload is kept, and `network` stays as sent. A malformed value stops the collector at start-up. An event that does not decrypt (a rotated key) is stored as sent, and a warning names the app. |

Registered apps:

```json
[
  { "key": "public-key-1", "app_id": "com.example.game" },
  {
    "key": "public-key-2",
    "app_id": "com.example.other",
    "require_attestation": true,
    "attestation": { "type": "firebase_app_check", "project_number": "123456789", "firebase_app_ids": ["1:123456789:android:0a1b2c3d"] }
  }
]
```

App keys are public: they ship inside the game. Attestation is what proves a batch comes from your real app. List the app's Firebase app IDs (Firebase console → Project settings → Your apps) in `firebase_app_ids`: without them, a token from any other app of the same Firebase project is accepted too, and the collector logs a warning at startup.

## Endpoints

| Endpoint | Purpose |
|---|---|
| `POST /v1/batch`, `OPTIONS /v1/batch` | Ingestion, with CORS for browser and WebView games |
| `GET /healthz` | Liveness |
| `GET /readyz` | Readiness: `200` only when ClickHouse answers |

## ClickHouse

Versioned migrations live in [`internal/store/migrations`](internal/store/migrations) and are tracked in `aries.schema_migrations`. Roles and grants live in [`migrations/always`](internal/store/migrations/always) and are re-applied on every run, because backups restore databases but not roles. Together they create:

| Object | Purpose |
|---|---|
| `aries.events` | Raw events. `ReplacingMergeTree` keyed by `(app_id, install_id, event_id)`, so duplicates collapse and the earliest `server_ts` wins. Query with `FINAL` when exact counts matter. |
| `aries.rejected_events` | Rejected events and reasons, deleted after 30 days |
| Role `aries_writer` | For the collector: insert and read raw events |
| Role `aries_transformer` | For the dbt job: read raw events, own `aries_metrics` |
| Role `aries_reader` | For dashboards: read `aries_metrics` only |

Create users for each role in your deployment, for example:

```sql
CREATE USER collector IDENTIFIED BY '...' DEFAULT ROLE aries_writer;
GRANT aries_writer TO collector;
```

## Development

```sh
go generate ./...     # copy spec/v0.1/schema into the binary after a schema change
go test ./...         # unit tests; integration tests are skipped without ClickHouse

# Integration tests against a local ClickHouse
docker run -d --name ch -p 8123:8123 -e CLICKHOUSE_PASSWORD=dev clickhouse/clickhouse-server:25.8
ARIES_TEST_CLICKHOUSE_URL=http://localhost:8123 ARIES_TEST_CLICKHOUSE_PASSWORD=dev go test -p 1 ./...

docker build -t aries-collector .
```

A test fails if the embedded schemas differ from `spec/v0.1/schema`.
