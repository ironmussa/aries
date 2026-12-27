# Deploying Aries on Railway

The same images as [docker-compose.yml](../docker-compose.yml), as Railway services in one project. Railway's private network connects them; only the collector and Lightdash get public domains.

> **Status:** the whole stack runs on Railway (Hobby plan). Verified against the public domains: collector health checks, CORS, a 155-event gzip batch, deduplication, app-key rejection, the beacon form and the TypeScript SDK sending from a browser; the collector writes as the limited `collector` user; the hourly metrics job builds dbt and publishes to Lightdash; all six starter charts of the *Aries overview* dashboard return results. The one-click template is defined in [template.md](template.md): it deploys the same stack from published images with no manual step.

### Deploying without a GitHub connection

If Railway cannot read the repository (the GitHub app is not installed on it), upload the code with the Railway CLI instead. With a project token:

```sh
RAILWAY_TOKEN=<project token> railway up --service <collector service id> --environment production --detach
```

Run it from the repository root with the service's root directory set to `collector` (or `metrics`). Do not use `railway up collector --path-as-root`: the upload then left out `cmd/collector` and the build failed. Railway's builder supports only cache mounts in Dockerfiles, which is why the images take proxy CA certificates from an `extra-ca/` folder rather than a build secret.

### Lessons from the first deployment

- **Force the Dockerfile builder.** A first upload detects the Dockerfile, but redeploys can fall back to Railpack. Set the variable `RAILWAY_DOCKERFILE_PATH=Dockerfile` on the collector and metrics services.
- **Config-as-code needs its path.** With a root directory such as `metrics`, Railway still looks for `railway.toml` at the repository root. Set the service's config file path to `metrics/railway.toml` (or `collector/railway.toml`), or set the start command, cron schedule and health check in the service settings.
- **The metrics job's first run** must be `setup`: set the start command to `/app/docker/run.sh setup` (or `ARIES_JOB_MODE=setup`), read `LIGHTDASH_PROJECT_UUID=` from its logs, then switch to `once` with the hourly cron. Every Lightdash CLI call is bounded by `LIGHTDASH_TIMEOUT_SECONDS` (default 600).
- **Private network:** `*.railway.internal` resolves to IPv6. ClickHouse, Postgres and Lightdash listen on it as is; SeaweedFS needs `-ip.bind=::`. Start commands replace the image entrypoint, so SeaweedFS starts with `/entrypoint.sh server ...`.
- **Size SeaweedFS volumes for the disk.** Each volume file takes its full size on disk when it is created, and every bucket gets seven. With the default sizes a 5 GB Railway volume fills up, and SeaweedFS then crash-loops with `no space left on device`. Start it with `-volume.max=40 -master.volumeSizeLimitMB=64`. If the disk is already full, wipe `/data` once (a start command of `rm -rf /data/*`), restore the real start command and create the buckets again; Lightdash only keeps cached results there.
- **Limit ClickHouse's own logs.** With the default configuration its system log tables (`asynchronous_metric_log`, `text_log`, `trace_log`, `metric_log`...) grew by about 150 MB a day and filled the 5 GB volume in a month, while the events took 14 MB. The collector then failed every insert with `NOT_ENOUGH_SPACE`. Install [`system-logs.xml`](../clickhouse/system-logs.xml) with the start command in [template.md](template.md). If the disk is already full, `TRUNCATE TABLE system.<table>` frees the space at once.
- **Project tokens cannot delete services.** Remove one-off helper services from the dashboard.
- **Create the Lightdash admin before giving Lightdash a public domain**: until then, anyone who finds the URL can register the first account and become the admin. With `LIGHTDASH_ADMIN_EMAIL` and `LIGHTDASH_ADMIN_PASSWORD`, the metrics job registers it over the private network as soon as Lightdash answers; add the domain once its log says `registered the Lightdash admin`.

## Plan and limits

Use the **Pro** plan: Hobby volumes stop at 5 GB, which is too small for events. Volume storage costs 0.15 USD per GB-month and backups are billed by incremental size.

## Services

| Service | Source | Public | Volume | Notes |
|---|---|---|---|---|
| `clickhouse` | Image `clickhouse/clickhouse-server:25.8` | no | `/var/lib/clickhouse` | Turn on **scheduled volume backups** from day one. Start command and `ARIES_CLICKHOUSE_CONFIG` as in [template.md](template.md), to limit its own logs |
| `collector` | Repo, root directory `collector` | yes (HTTPS) | — | Uses [`collector/railway.toml`](../../collector/railway.toml): Dockerfile build, health check on `/readyz` |
| `metrics` | Repo, root directory `metrics` | no | — | Uses [`metrics/railway.toml`](../../metrics/railway.toml): runs `run.sh once` every hour at :17 as a cron job |
| `lightdash` | Image `lightdash/lightdash:3.350.1` | yes (HTTPS) | — | |
| `lightdash-db` | Railway PostgreSQL | no | managed | |
| `s3` | Image `chrislusf/seaweedfs:4.01`, or any S3 service | no | `/data` | Start command `/entrypoint.sh server -dir=/data -volume.max=40 -master.volumeSizeLimitMB=64 -s3 -s3.port=8333 -ip.bind=::` (see `../seaweedfs/start-s3.sh`) |
| `mcp` (optional) | Repo, root directory `/`, `RAILWAY_DOCKERFILE_PATH=mcp/Dockerfile` | yes (HTTPS) | — | Read-only MCP server for AI assistants; variables in [`mcp/README.md`](../../mcp/README.md) (`lightdash` ClickHouse user, `ARIES_MCP_TOKEN`) |

Railway injects `PORT`; the collector listens on it automatically.

## Variables

Reference other services through Railway's private domains (`<service>.railway.internal`).

**collector**

| Variable | Value |
|---|---|
| `ARIES_CLICKHOUSE_URL` | `http://clickhouse.railway.internal:8123` |
| `ARIES_CLICKHOUSE_USER` / `ARIES_CLICKHOUSE_PASSWORD` | `collector` and its password |
| `ARIES_AUTO_MIGRATE` | `false` |
| `ARIES_APPS` | Registered apps JSON (see `collector/README.md`) |
| `ARIES_TRUST_FORWARDED_FOR` | `true` (Railway's edge sets `X-Forwarded-For`) |
| `ARIES_META_INSTALL_REFERRER_KEYS` | Optional, secret: `app_id=<Meta Install Referrer decryption key>`, to attribute Meta installs to their campaign and ad (see `collector/README.md`) |

**metrics**

| Variable | Value |
|---|---|
| `ARIES_CLICKHOUSE_HOST` / `ARIES_CLICKHOUSE_PORT` | `clickhouse.railway.internal` / `8123` |
| `ARIES_CLICKHOUSE_USER` / `ARIES_CLICKHOUSE_PASSWORD` | `dbt` and its password |
| `LIGHTDASH_URL` | `http://lightdash.railway.internal:8080` |
| `LIGHTDASH_API_KEY`, `LIGHTDASH_PROJECT_UUID` | From the first-time setup |
| `LIGHTDASH_CLICKHOUSE_USER` / `LIGHTDASH_CLICKHOUSE_PASSWORD` | `lightdash` and its password |
| `ARIES_CATALOG_CSV` | Optional: the game's display-name catalog, as CSV (see `metrics/README.md`) |
| `ARIES_JOURNEY_CSV` | Optional: the game's journey funnels, as CSV (see "Journey funnels" in `metrics/README.md`) |
| `ARIES_META_ACCESS_TOKEN`, `ARIES_META_AD_ACCOUNTS`, `ARIES_GOOGLE_ADS_*`, `ARIES_AD_SPEND_APP_ID`, `ARIES_AD_SPEND_SINCE` | Optional: read paid acquisition spend from the Meta and Google Ads APIs on every refresh (see "Ad spend from the networks" in `metrics/README.md`) |
| `ARIES_AD_SPEND_CSV` | Optional: paid acquisition spend from the ad networks, as CSV (see `ad_spend.csv` in `metrics/README.md`; `metrics/tools/convert_ad_spend.py` converts Meta and Google Ads exports) |
| `ARIES_EXCHANGE_RATES_CSV` | Optional: USD rates (`rate_date,currency,usd_rate`) for purchase currencies the ECB does not publish, such as COP or ARS |
| `ARIES_CAMPAIGN_CSV` | Optional: the game's live-event steps, as CSV (see `campaign_steps.csv` in `metrics/README.md`) |
| `ARIES_GAME_CONFIG_CSV` | Optional: the game's metric settings (stall threshold, encounter key, pacing segment and exclusions), as CSV (see `game_config.csv` in `metrics/README.md`) |

**lightdash**: the same variables as in `docker-compose.yml`, with `SITE_URL` set to its public HTTPS domain, `SECURE_COOKIES=true`, `TRUST_PROXY=true` and `RUDDERSTACK_ANALYTICS_DISABLED=true`.

## First deployment

The quickest path is the template ([template.md](template.md)). By hand, in this order:

1. Create `clickhouse` (with its volume and `CLICKHOUSE_PASSWORD`) and `s3`.
2. Run `bootstrap` once: the collector image with the start command `/collector bootstrap`. It waits for both services, then applies the migrations, creates the three users and creates the buckets. It is safe to run again.
3. Deploy `lightdash-db` and `lightdash`.
4. Deploy `metrics` with `LIGHTDASH_ADMIN_EMAIL` and `LIGHTDASH_ADMIN_PASSWORD`: its first run registers that admin, creates the project and uploads the starter dashboards. Alternatively, create the admin and a token yourself, run `/app/docker/run.sh setup` once and set `LIGHTDASH_API_KEY` and `LIGHTDASH_PROJECT_UUID`.
5. Deploy `collector` and point the game's SDK at its public domain.

## Blocking the Lightdash CLI's telemetry

The Lightdash CLI in the metrics image sends usage analytics with no opt-out, and its requests have no timeout. The image preloads [`metrics/docker/block-telemetry.cjs`](../../metrics/docker/block-telemetry.cjs), which makes the lookup of the analytics host fail immediately, so nothing is sent on Railway or anywhere else.
