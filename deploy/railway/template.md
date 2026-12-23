# Railway template

The definition of the one-click **Deploy on Railway** template for the Aries stack: **template code `ETgrmx`**, deployed from <https://railway.com/new/template/ETgrmx> (saved, not yet published to the marketplace). Railway builds templates in its template editor rather than from a file, so this page is the source of truth: create or update the template by copying each service below into the editor (*Workspace → Templates → New template*), then put the template's button in the main README.

A deployment from this template needs no manual step. The only input is the admin's email.

```text
clickhouse ─┐
s3 ─────────┼─ bootstrap (one-shot: tables, roles, users, buckets)
            │
collector ──┘  public: POST /v1/batch
lightdash-db ─ lightdash  public: dashboards
metrics (dbt every hour; registers the Lightdash admin and creates the project on its first run)
```

## Images

The template uses `sha-2168661` of both images. To move it to a newer build, change the image tag of `bootstrap`, `collector` and `metrics` in the template editor and update this page.

## Before publishing

1. The images workflow ([`.github/workflows/images.yml`](../../.github/workflows/images.yml)) publishes `ghcr.io/argenisleon/aries-collector` and `ghcr.io/argenisleon/aries-metrics` on every push to the default branch. **Make both packages public** once (GitHub → *Packages* → package → *Package settings* → *Change visibility*). Railway cannot pull private images from a template.
2. Pin the images to a published tag: `sha-<commit>` now, and a version such as `0.1.0` once tags `v*` exist. Never use `edge` in the template, so that a deployment is reproducible.

## Services

Variables in `${{ … }}` are Railway template functions and references:
- `secret(n)` generates a random value once per deployment.
- `service.VAR` reads another service's variable.

Every variable not listed keeps its default.

### `clickhouse`

| Setting | Value |
|---|---|
| Source | Image `clickhouse/clickhouse-server:25.8` |
| Start command | `/bin/sh -c "echo $ARIES_CLICKHOUSE_CONFIG \| base64 -d > /etc/clickhouse-server/config.d/system-logs.xml && exec /entrypoint.sh"` |
| Volume | `/var/lib/clickhouse` (turn on scheduled backups after deploying) |

| Variable | Value |
|---|---|
| `CLICKHOUSE_PASSWORD` | `${{ secret(32) }}` |
| `CLICKHOUSE_DEFAULT_ACCESS_MANAGEMENT` | `1` |
| `ARIES_COLLECTOR_CLICKHOUSE_PASSWORD` | `${{ secret(32) }}` |
| `ARIES_DBT_CLICKHOUSE_PASSWORD` | `${{ secret(32) }}` |
| `ARIES_LIGHTDASH_CLICKHOUSE_PASSWORD` | `${{ secret(32) }}` |
| `ARIES_CLICKHOUSE_CONFIG` | `base64 -w0 deploy/clickhouse/system-logs.xml` (the file, base64-encoded) |

`ARIES_CLICKHOUSE_CONFIG` and the start command install [`system-logs.xml`](../clickhouse/system-logs.xml), which turns off most of ClickHouse's diagnostic log tables and keeps 7 days of the rest. Without it they fill a 5 GB volume in about a month (see the [lessons](README.md#lessons-from-the-first-deployment)).

The three component passwords live on `clickhouse` so that one place owns them; the other services reference them.

### `s3`

| Setting | Value |
|---|---|
| Source | Image `chrislusf/seaweedfs:4.01` |
| Start command | `/entrypoint.sh server -dir=/data -volume.max=40 -master.volumeSizeLimitMB=64 -s3 -s3.port=8333 -ip.bind=::` |
| Volume | `/data` |

No variables are needed. The service has no public domain and no S3 identities: only the services of this project can reach it, on the private network. The volume sizes keep it inside a 5 GB disk (see the [lessons](README.md#lessons-from-the-first-deployment)).

### `bootstrap`

| Setting | Value |
|---|---|
| Source | Image `ghcr.io/argenisleon/aries-collector:<tag>` |
| Start command | `/collector bootstrap` |
| Restart policy | On failure, 10 retries |

| Variable | Value |
|---|---|
| `ARIES_CLICKHOUSE_URL` | `http://${{ clickhouse.RAILWAY_PRIVATE_DOMAIN }}:8123` |
| `ARIES_CLICKHOUSE_PASSWORD` | `${{ clickhouse.CLICKHOUSE_PASSWORD }}` |
| `ARIES_COLLECTOR_CLICKHOUSE_PASSWORD` | `${{ clickhouse.ARIES_COLLECTOR_CLICKHOUSE_PASSWORD }}` |
| `ARIES_DBT_CLICKHOUSE_PASSWORD` | `${{ clickhouse.ARIES_DBT_CLICKHOUSE_PASSWORD }}` |
| `ARIES_LIGHTDASH_CLICKHOUSE_PASSWORD` | `${{ clickhouse.ARIES_LIGHTDASH_CLICKHOUSE_PASSWORD }}` |
| `ARIES_S3_ENDPOINT` | `http://${{ s3.RAILWAY_PRIVATE_DOMAIN }}:8333` |

The bootstrap waits up to 10 minutes for ClickHouse and S3 to answer, then:
1. Applies the migrations.
2. Creates the users `collector`, `dbt` and `lightdash` with their roles.
3. Creates the `lightdash` and `backups` buckets.
4. Exits.

Running it again is safe. Redeploy it after changing a password, or after an upgrade that adds migrations. It is the only service holding the ClickHouse admin password.

### `collector`

| Setting | Value |
|---|---|
| Source | Image `ghcr.io/argenisleon/aries-collector:<tag>` |
| Public domain | Yes, target port `8080` |
| Health check | `/readyz` |
| Restart policy | On failure |

| Variable | Value |
|---|---|
| `PORT` | `8080` |
| `RAILWAY_HEALTHCHECK_TIMEOUT_SEC` | `600` (the first deploy waits for `bootstrap`; the editor has no timeout field) |
| `ARIES_CLICKHOUSE_URL` | `http://${{ clickhouse.RAILWAY_PRIVATE_DOMAIN }}:8123` |
| `ARIES_CLICKHOUSE_USER` | `collector` |
| `ARIES_CLICKHOUSE_PASSWORD` | `${{ clickhouse.ARIES_COLLECTOR_CLICKHOUSE_PASSWORD }}` |
| `ARIES_AUTO_MIGRATE` | `false` |
| `ARIES_TRUST_FORWARDED_FOR` | `true` |
| `ARIES_APP_KEY` | `${{ secret(32) }}` |
| `ARIES_APPS` | `[{"key":"${{ ARIES_APP_KEY }}","app_id":"com.example.game"}]` |

The template editor cannot ask for part of a value, so `ARIES_APPS` is deployed with `com.example.game` and its description asks the deployer to replace it with their game's app id. The game's SDK uses the collector's public domain as its endpoint and `ARIES_APP_KEY` as its key. The key is public by design: it identifies the app and is not a secret. Add apps to `ARIES_APPS` later; see [`collector/README.md`](../../collector/README.md).

### `lightdash-db`

| Setting | Value |
|---|---|
| Source | Image `postgres:16-alpine` |
| Volume | `/var/lib/postgresql/data` |

| Variable | Value |
|---|---|
| `POSTGRES_USER` | `lightdash` |
| `POSTGRES_PASSWORD` | `${{ secret(32) }}` |
| `POSTGRES_DB` | `lightdash` |
| `PGDATA` | `/var/lib/postgresql/data/pgdata` (Railway volumes contain `lost+found`, which Postgres refuses as a data directory) |

### `lightdash`

| Setting | Value |
|---|---|
| Source | Image `lightdash/lightdash:3.350.1` |
| Public domain | Yes, target port `8080` |
| Health check | `/api/v1/health` |

| Variable | Value |
|---|---|
| `PORT` | `8080` |
| `PGHOST` | `${{ lightdash-db.RAILWAY_PRIVATE_DOMAIN }}` |
| `PGPORT` | `5432` |
| `PGUSER` | `lightdash` |
| `PGPASSWORD` | `${{ lightdash-db.POSTGRES_PASSWORD }}` |
| `PGDATABASE` | `lightdash` |
| `LIGHTDASH_SECRET` | `${{ secret(48) }}` |
| `SITE_URL` | `https://${{ RAILWAY_PUBLIC_DOMAIN }}` |
| `SECURE_COOKIES` | `true` |
| `TRUST_PROXY` | `true` |
| `S3_ENDPOINT` | `http://${{ s3.RAILWAY_PRIVATE_DOMAIN }}:8333` |
| `S3_BUCKET` | `lightdash` |
| `S3_REGION` | `us-east-1` |
| `S3_ACCESS_KEY` | `aries` (any value: the storage has no identities) |
| `S3_SECRET_KEY` | `${{ secret(32) }}` |
| `S3_FORCE_PATH_STYLE` | `true` |
| `RUDDERSTACK_ANALYTICS_DISABLED` | `true` |

Never add `LIGHTDASH_LICENSE_KEY` (see [`../lightdash/LICENSING.md`](../lightdash/LICENSING.md)).

### `metrics`

| Setting | Value |
|---|---|
| Source | Image `ghcr.io/argenisleon/aries-metrics:<tag>` |
| Start command | `/app/docker/run.sh loop` |
| Restart policy | On failure |

| Variable | Value |
|---|---|
| `ARIES_CLICKHOUSE_HOST` | `${{ clickhouse.RAILWAY_PRIVATE_DOMAIN }}` |
| `ARIES_CLICKHOUSE_PORT` | `8123` |
| `ARIES_CLICKHOUSE_USER` | `dbt` |
| `ARIES_CLICKHOUSE_PASSWORD` | `${{ clickhouse.ARIES_DBT_CLICKHOUSE_PASSWORD }}` |
| `LIGHTDASH_URL` | `http://${{ lightdash.RAILWAY_PRIVATE_DOMAIN }}:8080` |
| `LIGHTDASH_CLICKHOUSE_USER` | `lightdash` |
| `LIGHTDASH_CLICKHOUSE_PASSWORD` | `${{ clickhouse.ARIES_LIGHTDASH_CLICKHOUSE_PASSWORD }}` |
| `LIGHTDASH_ADMIN_EMAIL` | Empty and required: the template asks the deployer for it |
| `LIGHTDASH_ADMIN_PASSWORD` | `Aries-${{ secret(24) }}-1` (Lightdash requires a letter and a digit) |
| `ARIES_DBT_INTERVAL_SECONDS` | `3600` |

The job runs as soon as it is deployed. It registers `LIGHTDASH_ADMIN_EMAIL` as the Lightdash admin as soon as Lightdash answers, because the first account to register becomes the admin and the URL is public. Its log then says `registered the Lightdash admin`. If that line never appears and the job cannot sign in, someone else registered first: delete the `lightdash-db` volume and deploy again.

Its first runs retry every minute until ClickHouse (after `bootstrap`) answers. The first successful run:
1. Creates the project *Aries metrics*.
2. Uploads the *Aries overview* dashboard.

After that it refreshes every hour. Each run signs in as the admin, uses a personal access token that expires in an hour, and revokes it at the end.

The admin signs in to Lightdash with the email they entered and the password shown in the `metrics` service's variables, then changes it. If they change it, they must update `LIGHTDASH_ADMIN_PASSWORD` too, or create a token by hand and switch to `LIGHTDASH_API_KEY` plus `LIGHTDASH_PROJECT_UUID` (see [`metrics/docker/run.sh`](../../metrics/docker/run.sh)).

## Verified

A fresh deployment from template `ETgrmx` (2026-11-20) came up with no manual step:
1. All seven services deployed and `bootstrap` completed.
2. The metrics job registered the admin, created *Aries metrics* with 6 charts and the *Aries overview* dashboard.
3. The collector accepted the 155-event fixture.
4. After a refresh, all six charts answered with the expected values.

## Verifying a template change

The same services, with Docker instead of Railway, are what the template was verified with:
1. Starting from empty volumes, `bootstrap` completed twice.
2. The metrics job registered the admin, created the project and published.
3. A 155-event batch sent to the collector showed up in all six starter charts.

Repeat that check on a fresh Railway deployment from the template before publishing a change:
1. Send the metrics fixture (`metrics/fixtures/events.jsonl`) to `https://<collector domain>/v1/batch` with the app key.
2. Wait for the next refresh, or redeploy `metrics`.
3. Open *Aries overview*.
