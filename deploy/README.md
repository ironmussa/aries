# Aries deployment

The reference stack as one `docker-compose.yml`. The same images run on any host with Docker and on Railway (see [railway/](railway/)).

| Service | Image | Purpose |
|---|---|---|
| `clickhouse` | `clickhouse/clickhouse-server:25.8` | Event storage and metric tables |
| `migrate` | built from `../collector` | One-shot: tables and roles (`collector migrate`) |
| `clickhouse-users` | `clickhouse/clickhouse-server:25.8` | One-shot: one user per component with the smallest role |
| `collector` | built from `../collector` | `POST /v1/batch` on port 8080 |
| `metrics` | built from `../metrics` | dbt refresh every hour, then publishes the metrics to Lightdash |
| `lightdash` | `lightdash/lightdash:3.350.1` | Dashboards on port 8081 |
| `lightdash-db` | `postgres:16-alpine` | Lightdash metadata |
| `s3` | `chrislusf/seaweedfs:4.01` | S3-compatible storage for Lightdash results and ClickHouse backups |
| `s3-bucket` | `amazon/aws-cli:2.22.35` | One-shot: creates the bucket through the S3 API |

ClickHouse users and their roles:

| User | Role | Can |
|---|---|---|
| `collector` | `aries_writer` | Insert raw events, read them for deduplication |
| `dbt` | `aries_transformer` | Read raw events, write `aries_metrics` |
| `lightdash` | `aries_reader` | Read `aries_metrics` only |

## Start

```sh
cp .env.example .env        # then set every change-me (openssl rand -hex 24)
docker compose up -d --build
```

The collector answers at `http://localhost:8080/v1/batch` once `migrate` and `clickhouse-users` have finished.

## First-time Lightdash setup

1. Open `http://localhost:8081`, create the admin account and the organization.
2. In Lightdash, go to *Settings → Personal access tokens* and create a token. Put it in `.env` as `LIGHTDASH_API_KEY`.
3. Create the project and upload the starter dashboards:

   ```sh
   docker compose run --rm metrics setup
   ```

   The last line prints `LIGHTDASH_PROJECT_UUID=...`. Put it in `.env` and run `docker compose up -d metrics`.

From then on the `metrics` service refreshes every `ARIES_DBT_INTERVAL_SECONDS` (default 3600) and republishes the metric definitions.

## Smoke test

`smoke_test.py` runs the whole path on a fresh stack: it starts the services, creates a Lightdash admin and project, sends the metrics fixture to the collector, runs the metrics job and checks through the Lightdash API that the events show up (DAU of 16), that installs are split by attribution as expected, and that the *Aries overview* dashboard and its charts exist.

```sh
python smoke_test.py            # builds the images; add --keep to leave the stack running
```

## Production notes

- **TLS:** put the collector and Lightdash behind HTTPS. Set `LIGHTDASH_SITE_URL` to the public URL, `LIGHTDASH_SECURE_COOKIES=true` and `LIGHTDASH_TRUST_PROXY=true`, and `ARIES_TRUST_FORWARDED_FOR=true` for the collector's country lookup.
- **Country lookup:** mount a country database (for example the free DB-IP *IP to Country Lite*, CC BY 4.0) and set `ARIES_GEOIP_DB`.
- **ClickHouse file limits:** ClickHouse recommends `ulimits: nofile: 262144` on its container. Add it when the host allows it.
- **Backups:** see [Backup and restore](#backup-and-restore).
- **Builds behind a TLS-intercepting proxy:** copy the proxy's CA certificate into `collector/extra-ca/` and `metrics/extra-ca/` as `*.crt`; both Dockerfiles install it in an early layer (works with any builder, including Railway's).
- Never set `LIGHTDASH_LICENSE_KEY` (see [lightdash/LICENSING.md](lightdash/LICENSING.md)).

## Backup and restore

ClickHouse is backed up to the `backups` bucket of the S3 storage with ClickHouse's native `BACKUP ... TO S3`. Both databases (`aries` raw events and `aries_metrics`) go into one backup named by its UTC time.

```sh
docker compose --profile tools run --rm backup backup          # -> backup 20261120T031500Z written to backups
docker compose --profile tools run --rm backup list
```

Schedule the first command (for example daily with cron on the host). In production, point `S3_ENDPOINT` of the `backup` service at storage outside the ClickHouse host, so a lost machine does not take its backups with it. On Railway, also enable scheduled volume backups on the ClickHouse volume.

Restore into an **empty** ClickHouse (a new volume), then re-create the users:

```sh
docker compose up -d clickhouse s3
docker compose --profile tools run --rm backup restore 20261120T031500Z
docker compose run --rm migrate              # re-applies roles; tables already exist
docker compose run --rm clickhouse-users
docker compose up -d
```

Restoring refuses to overwrite existing tables, which protects a running database from an accidental restore.
