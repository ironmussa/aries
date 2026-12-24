# Lightdash for Aries

Read-only dashboards for game designers. Metric definitions come from the dbt project in [`metrics/`](../../metrics/); the starter charts and dashboard live as code in [`metrics/lightdash/`](../../metrics/lightdash/). See [LICENSING.md](LICENSING.md) for which Lightdash features the deployment uses.

## Requirements

| Service | Why |
|---|---|
| Lightdash `lightdash/lightdash:3.350.1` | The app |
| PostgreSQL 16 | Lightdash's own metadata (users, charts, dashboards) |
| S3-compatible storage | Required by current Lightdash versions for query results and exports. The reference deployment uses SeaweedFS (Apache 2.0); any S3 service works. **Create the bucket through the S3 API** (`CreateBucket`): SeaweedFS does not serve buckets created from its shell. |
| ClickHouse user with role `aries_reader` | Lightdash can read `aries_metrics` and nothing else |

Settings worth knowing:

| Variable | Value | Why |
|---|---|---|
| `RUDDERSTACK_ANALYTICS_DISABLED` | `true` | Stops Lightdash from sending usage analytics to its vendor |
| `LIGHTDASH_LICENSE_KEY` | never set | Keeps enterprise code inactive (see LICENSING.md) |
| `S3_ENDPOINT`, `S3_BUCKET`, `S3_REGION`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_FORCE_PATH_STYLE=true` | your storage | Results storage |

## Publish the metrics

The Lightdash CLI (same version as the server, Node.js 24) compiles the dbt project and uploads the explores. Use the read-only ClickHouse user, because the project's warehouse connection is created from these credentials:

```sh
cd metrics
lightdash login https://lightdash.example.com --token <personal access token>
ARIES_DBT_TARGET=clickhouse ARIES_CLICKHOUSE_HOST=<host> \
ARIES_CLICKHOUSE_USER=lightdash ARIES_CLICKHOUSE_PASSWORD=<password> \
  lightdash deploy --create "Aries metrics" --profiles-dir . --target clickhouse \
    --select path:models/core --non-interactive
```

Only `models/core` is published: staging models are internal. Use `--target clickhouse_tls` for ClickHouse over TLS. Later runs use `lightdash deploy` without `--create`.

## Starter dashboards as code

```sh
lightdash upload --project <project uuid> --force     # create or update charts and dashboards
lightdash download --project <project uuid>           # save changes made in the UI back to files
```

| Chart | Type | Explore |
|---|---|---|
| Cohort retention | Table pivoted by day, color scale (darker is better) | `retention` |
| Onboarding funnel | Funnel | `onboarding_funnel` |
| Difficulty by level | Bar and line, levels in play order: players per level and stalled share | `stall_summary` |
| Attempts per user | Line | `attempts_daily` |
| Ad fatigue | Line: next-day churn by ads seen | `ad_fatigue` |
| Revenue | Stacked bar: ad and purchase revenue | `revenue_daily` |

All six are on the **Aries overview** dashboard. Color-scale rules on percentage fields use 0–100, because Lightdash compares the displayed percentage.
