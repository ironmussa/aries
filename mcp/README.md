# Aries MCP server

Lets an AI assistant (Claude Code, Codex, or any [MCP](https://modelcontextprotocol.io) client) answer questions about a game's Aries metrics. Questions look like these:
- "How did my game do last week?"
- "Which campaign retains best?"
- "Where do players stall?"

It is read-only. It sees the metric tables (`aries_metrics`) and the live arrival counters, never the raw events.

## Tools

| Tool | What it answers |
|---|---|
| `list_metrics` | The metric tables, their columns and the official definition of every metric (from the dbt models). The assistant quotes these definitions. |
| `list_apps` | Which games have data, and for which dates |
| `live_events` | What arrived in the last minutes (seconds old, no wait for the metrics refresh): events by name and app version, and rejections by reason. For checking that a build or test device is sending. |
| `kpi_summary` | Headline numbers for a game and a date range: installs, average DAU, D1/D7/D30 retention, sessions per user, ad and purchase revenue, ARPDAU and payer conversion, and telemetry gaps (days with far fewer installs in Aries than the ad networks report) |
| `display_names` | Readable names for codes (items, currencies, placements, products) from the game's catalog |
| `query_metrics` | Any other question, as one read-only SQL query on the metric tables (up to 1000 rows) |

The server also gives the assistant instructions about the data:
- Days are UTC.
- Retention is empty, not 0, until its day has ended.
- Ratios are ratios of sums.
- `unknown` attribution is not organic.

## Safety

- **Database permissions are the guard.** The server connects as the `lightdash` ClickHouse user, whose role (`aries_reader`) can only `SELECT` from `aries_metrics`. Raw events (`aries.events`), with their install ids, cannot be read, whatever SQL is sent.
- **Every query** runs with `readonly=1`, a 15-second time limit and a row limit, which a `SETTINGS` clause in the SQL cannot change. Values are passed as query parameters, never concatenated. A SQL pre-check rejects anything but a single read statement, so mistakes give clear errors.
- **The HTTP mode needs a bearer token** (`ARIES_MCP_TOKEN`, at least 24 characters) and refuses to start without one. Treat the token like a password: anyone with it can read the metrics.

## Connect an assistant

Use the deployed server's URL (`https://<mcp domain>/mcp`) and its token.

**Claude Code**

```sh
claude mcp add --transport http aries https://<mcp domain>/mcp --header "Authorization: Bearer <token>"
```

**Codex CLI** (`~/.codex/config.toml`)

```toml
[mcp_servers.aries]
url = "https://<mcp domain>/mcp"
bearer_token_env_var = "ARIES_MCP_TOKEN"
```

Then `export ARIES_MCP_TOKEN=<token>` before starting Codex.

**Other MCP clients:** use the Streamable HTTP transport with the header `Authorization: Bearer <token>`. Connectors that require OAuth (such as custom connectors on claude.ai) are not supported yet.

## Run it

| Mode | Command | For |
|---|---|---|
| HTTP | `node dist/main.js --http` (port `PORT`, default 8080; path `/mcp`; health check `/healthz`) | A shared server, for example on Railway next to ClickHouse |
| stdio | `node dist/main.js` | An assistant on a machine that can reach ClickHouse directly |

| Variable | Value |
|---|---|
| `ARIES_CLICKHOUSE_URL` | for example `http://clickhouse.railway.internal:8123` |
| `ARIES_CLICKHOUSE_USER` / `ARIES_CLICKHOUSE_PASSWORD` | `lightdash` (role `aries_reader`) and its password |
| `ARIES_MCP_TOKEN` | Required for HTTP: `openssl rand -hex 32` |
| `ARIES_MCP_MAX_ROWS` | Optional, default 1000 |

**On Railway:**
- Add a service built from this repository with the repository root as its root directory, and the variable `RAILWAY_DOCKERFILE_PATH=mcp/Dockerfile` (settings in [`railway.toml`](railway.toml)).
- Give it a public domain on port 8080.
- It reaches ClickHouse over the private network.

## Development

```sh
npm ci && npm run build          # from the repository root
npm test -w mcp                  # tools tested through a real MCP client, with a fake database
npm run generate -w mcp          # after changing metrics/models/core/schema.yml
```

`src/generated/metrics.json` is generated from the dbt models' `schema.yml`, so metric definitions have one source. `npm run lint -w mcp` fails if it is out of date.
