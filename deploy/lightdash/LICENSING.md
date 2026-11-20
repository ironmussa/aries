# Lightdash licensing in the Aries reference deployment

> Reviewed against Lightdash commit `c75a2d1` (2026-11-19). Not legal advice: re-check when upgrading Lightdash.

Aries uses Lightdash for read-only dashboards. Aries ships only configuration (dbt metric definitions, dashboards as code and deployment files), never Lightdash code, so Aries itself stays Apache 2.0.

## How Lightdash is licensed

| Code | License | Use in production |
|---|---|---|
| Everything outside `ee/` directories | MIT | Free, including commercial use |
| `packages/backend/src/ee/` and `packages/frontend/src/ee/` | Lightdash Source Available License | Requires a paid Enterprise subscription; allowed without one only for development and testing |

The enterprise code is in the same image, but it is **only activated when a license key is configured** (`LIGHTDASH_LICENSE_KEY`; see `packages/backend/src/ee/index.ts`). Without a key, Lightdash runs with the MIT features only.

## Rule for the reference deployment

**Never set `LIGHTDASH_LICENSE_KEY`.** The deployment files in this repository do not set it, and the configuration does not depend on any feature below.

## Enterprise-only features (not used)

Grouped from the contents of the `ee/` directories:

| Area | Features |
|---|---|
| AI | AI agents and copilot, deep research, AI-generated charts, AI writeback, MCP server, managed agents |
| Access control | SCIM provisioning, custom roles, service accounts |
| Distribution | Embedding dashboards in other apps, commercial Slack integration, mobile push notifications |
| Content | Content review workflows, homepage builder, data apps, semantic studio |
| Operations | Pre-aggregate materialization, commercial cache, instance branding, billing and licensing |

None of these is needed for designers to explore metrics and view dashboards.

## Features the reference deployment uses (MIT core)

| Feature | Where it lives | Status |
|---|---|---|
| Explores built from dbt models and `meta.metrics` | Core | Used for every metric |
| Table chart with pivots and conditional formatting | Core | Used for the cohort retention heatmap |
| Cartesian charts (bar, line, area) | Core | Used for daily metrics |
| **Funnel chart** | Core: `ChartType.FUNNEL` in `packages/common`, `FunnelChartConfig` in the frontend | Available; used for the onboarding funnel |
| **Custom visualization** (Vega-Lite) | Core: `ChartType.CUSTOM`, `CustomChartType` in the frontend | Available. Only *AI-generated* custom charts are enterprise. |
| Big number, pie, treemap, gauge, map, sankey | Core | Available |
| Dashboards | Core | Used for the starter dashboards |
| Charts and dashboards as code (`lightdash upload` / `download`) | Core CLI | Used to ship the starter dashboards |
| Scheduled deliveries | Core scheduler | Available, not configured |
