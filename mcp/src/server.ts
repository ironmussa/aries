import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { checkReadOnlySql, QueryError, type QueryRunner } from "./clickhouse.js";
import catalog from "./generated/metrics.json" with { type: "json" };

export const SERVER_NAME = "aries-metrics";
export const SERVER_VERSION = "0.1.0";

export const INSTRUCTIONS = `Aries metrics for one or more games, read-only. Use it to answer questions from game designers and producers about retention, sessions, onboarding, difficulty, ads, revenue and acquisition.

How to answer well:
- Start with list_metrics to see the tables (dbt models in the aries_metrics database) and their official definitions. Quote a metric's definition when you report it.
- For "is data arriving / is my test device sending?", use live_events (seconds old). Other tables refresh periodically (see refreshed_at).
- For "how is the game doing" questions, use kpi_summary first. Use query_metrics (read-only SQL) for anything more specific.
- Days are UTC calendar days. Retention for day n is empty until that day has ended: never treat empty as 0.
- Ratios over a period are ratios of sums (for example sum(retained_installs) / sum(cohort_size)), never averages of daily ratios.
- Events carry codes; display_names gives readable names for items, currencies, placements and products.
- Installs whose source is 'unknown' had no attribution reported; they are not organic.
- If installs look low, check telemetry_gaps_daily (kpi_summary reports it): days when the ad networks report far more installs than Aries saw mean a build is not sending events, so every metric of those days is undercounted.
- Installs on a suspect app version (version_installs_daily: a fallback version, one below the game's minimum, or an old one reappearing) may belong to a release that does not report its version: mention them when kpi_summary or live_events flags them.
- Say which dates and game (app_id) a figure covers. Small samples are noisy: mention the count behind a rate.`;

type Text = { content: { type: "text"; text: string }[]; isError?: boolean };
const text = (t: string): Text => ({ content: [{ type: "text", text: t }] });
const fail = (t: string): Text => ({ content: [{ type: "text", text: t }], isError: true });

const DATE = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a date as YYYY-MM-DD");
const APP = z.string().min(1).max(128).describe("The game's app_id, for example com.example.game. Use list_apps to see them.");

/** A markdown table, with long cells shortened so answers stay readable. */
export function table(columns: string[], rows: unknown[][], truncated = false): string {
  if (!rows.length) return "No rows.";
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return (s.length > 120 ? s.slice(0, 117) + "..." : s).replace(/\|/g, "\\|").replace(/\n/g, " ");
  };
  const lines = [`| ${columns.join(" | ")} |`, `| ${columns.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map(cell).join(" | ")} |`)];
  if (truncated) lines.push("", `(Only the first ${rows.length} rows are shown: add filters or aggregate.)`);
  return lines.join("\n");
}

const ratio = (a: unknown, b: unknown): string => {
  const x = Number(a), y = Number(b);
  return y > 0 && Number.isFinite(x) ? `${((100 * x) / y).toFixed(1)}%` : "n/a";
};
/** Telemetry gaps from telemetry_gaps_daily rows [spend_date, network_installs, installs, gap_status]. */
export function telemetryLines(rows: unknown[][] | null): string[] {
  if (rows === null) return [];
  if (!rows.length) return ["- Telemetry gaps: no ad spend loaded in the range, nothing to compare installs with"];
  const judged = rows.filter((r) => r[3] === "gap" || r[3] === "ok");
  const gaps = rows.filter((r) => r[3] === "gap");
  if (!judged.length) return [`- Telemetry gaps: none judged (${rows.length} days with spend, but too few network-reported installs or not finished)`];
  const seen = judged.reduce((n, r) => n + Number(r[2]), 0), reported = judged.reduce((n, r) => n + Number(r[1]), 0);
  const plural = (n: number) => `${n} judged day${n === 1 ? "" : "s"}`;
  const total = `Aries saw ${seen} of ${reported} network-reported installs (${ratio(seen, reported)}) on ${plural(judged.length)}`;
  if (!gaps.length) return [`- Telemetry gaps: none. ${total}`];
  const days = gaps.map((r) => `${String(r[0]).slice(0, 10)} (${r[2]} of ${r[1]}, ${ratio(r[2], r[1])})`).join(", ");
  return [`- **Telemetry gaps on ${gaps.length} of ${plural(judged.length)}**: ${days}. Installs are not reaching Aries on those days (a build not sending events?), so every metric of those days is undercounted; check with live_events. ${total}`];
}

/** Orders versions as releases (major.minor.patch, suffixes ignored), as version_installs_daily does. */
export function versionKey(v: string): number {
  const part = (n: number) => Number(/^[0-9]+/.exec(v.split(".")[n] ?? "")?.[0] ?? 0);
  return part(0) * 1e8 + Math.min(part(1), 9999) * 1e4 + Math.min(part(2), 9999);
}

/** Why a version is suspect under a game's settings (game_config), or null. */
export function suspectVersion(version: string, fallbackVersions: string, minVersion: string): string | null {
  if (version === "(unknown)" || fallbackVersions.split(";").includes(version)) return "a fallback version (game_config.fallback_versions): the build may not be reporting its own";
  if (minVersion && versionKey(version) < versionKey(minVersion)) return `below the game's minimum version ${minVersion} (game_config.min_version)`;
  return null;
}

const SUSPECT_REASONS: Record<string, (row: unknown[]) => string> = {
  fallback: () => "a fallback version (the build may not be reporting its own)",
  below_minimum: () => "below the game's minimum version",
  reappeared: (r) => (r[5] === null || r[5] === undefined ? "an older version never installed before" : `an older version back after ${r[5]} days without installs`),
};

const money = (v: unknown) => (Number.isFinite(Number(v)) ? `$${Number(v).toFixed(2)}` : "n/a");

export function createServer(db: QueryRunner): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION }, { instructions: INSTRUCTIONS });

  const run = async (sql: string, params?: Record<string, string | number>) => {
    try {
      return await db.query(sql, params);
    } catch (e) {
      throw new QueryError(e instanceof Error ? e.message : String(e));
    }
  };

  server.registerTool(
    "list_metrics",
    {
      title: "List metrics",
      description: "Lists the metric tables (aries_metrics database), their columns and the official definition of every metric. Call it before writing SQL.",
      inputSchema: { table: z.string().optional().describe("Show only this table, with every column.") },
      annotations: { readOnlyHint: true },
    },
    async ({ table: only }) => {
      const models = catalog.models.filter((m) => !only || m.name === only);
      if (!models.length) return fail(`No table named ${only}. Tables: ${catalog.models.map((m) => m.name).join(", ")}.`);
      const out = models.map((m) => {
        const cols = m.columns.map((c) => {
          const metrics = (c as { metrics?: { name: string; type: string; label?: string; description?: string; sql?: string }[] }).metrics ?? [];
          const defs = metrics.map((d) => `    - metric \`${d.name}\` (${d.type}${d.sql ? `: ${d.sql}` : ""})${d.description ? ` ${d.description}` : d.label ? ` ${d.label}` : ""}`);
          const desc = (c as { description?: string }).description;
          return [`  - \`${c.name}\`${desc ? `: ${desc}` : ""}`, ...defs].join("\n");
        });
        return `### ${m.name}\n${m.description}\n${only || models.length === 1 ? cols.join("\n") : `Columns: ${m.columns.map((c) => c.name).join(", ")}`}`;
      });
      return text(out.join("\n\n") + (only ? "" : "\n\nCall list_metrics with `table` for column definitions."));
    },
  );

  server.registerTool(
    "list_apps",
    {
      title: "List games",
      description: "Lists the games (app_id) with data, their installs and the dates covered.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        const r = await run("SELECT app_id, count() AS installs, min(install_date) AS first_install, max(install_date) AS last_install FROM installs GROUP BY app_id ORDER BY installs DESC");
        return text(table(r.columns, r.rows));
      } catch (e) {
        return fail(`Query failed: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "kpi_summary",
    {
      title: "KPI summary",
      description:
        "Headline numbers for a game over a date range (UTC, inclusive): installs, average DAU, D1/D7/D30 retention of the cohorts installed in the range, sessions per user, ad and purchase revenue, ARPDAU and payer conversion, any telemetry gaps (days with far fewer installs in Aries than the ad networks report), and new installs on suspect app versions (fallback, below the minimum, or an old version reappearing).",
      inputSchema: { app_id: APP, from: DATE.describe("First day, YYYY-MM-DD (UTC)"), to: DATE.describe("Last day, YYYY-MM-DD (UTC), inclusive") },
      annotations: { readOnlyHint: true },
    },
    async ({ app_id, from, to }) => {
      if (from > to) return fail("`from` is after `to`.");
      const p = { app: app_id, from, to };
      const where = "app_id = {app:String} AND %c BETWEEN {from:Date} AND {to:Date}";
      try {
        const [inst, dau, ret, sess, rev, gaps] = await Promise.all([
          run(`SELECT count() AS installs, countIf(attribution_source = 'unknown') AS unattributed FROM installs WHERE ${where.replace("%c", "install_date")}`, p),
          run(`SELECT avg(dau), count() FROM daily_active_users WHERE ${where.replace("%c", "activity_date")}`, p),
          run(`SELECT day_n, sumIf(cohort_size, retained_installs IS NOT NULL), sum(retained_installs), countIf(retained_installs IS NULL) FROM retention WHERE ${where.replace("%c", "cohort_date")} AND day_n IN (1, 7, 30) GROUP BY day_n ORDER BY day_n`, p),
          run(`SELECT sum(sessions), sum(users) FROM sessions_daily WHERE ${where.replace("%c", "activity_date")}`, p),
          run(`SELECT sum(ad_revenue), sum(purchase_revenue), sum(dau), sum(payers) FROM revenue_daily WHERE ${where.replace("%c", "activity_date")}`, p),
          // Optional: a deployment without ad spend (or built before this table) still gets its summary.
          run(`SELECT spend_date, network_installs, installs, gap_status FROM telemetry_gaps_daily WHERE ${where.replace("%c", "spend_date")} ORDER BY spend_date`, p).catch(() => null),
        ]);
        // A deployment refreshed before version_installs_daily existed has no such table: no warning then.
        const suspects = await run(
          `SELECT install_date, app_version, suspect_reason, installs, latest_version, days_since_previous FROM version_installs_daily WHERE ${where.replace("%c", "install_date")} AND suspect ORDER BY install_date, app_version LIMIT 50`,
          p,
        ).catch(() => null);
        const [installs, unattributed] = inst.rows[0] ?? [0, 0];
        const [avgDau, days] = dau.rows[0] ?? [null, 0];
        const [sessions, users] = sess.rows[0] ?? [0, 0];
        const [ads, purchases, userDays, payerDays] = rev.rows[0] ?? [0, 0, 0, 0];
        // Only cohorts whose day n has ended count, in the numerator and the denominator.
        const retLines = ret.rows.map(([n, size, kept, pending]) =>
          Number(size) > 0
            ? `- D${n}: ${ratio(kept, size)} of ${size} installs` + (Number(pending) > 0 ? ` (${pending} more cohort days not finished yet, excluded)` : "")
            : `- D${n}: not available yet (no cohort in the range has reached day ${n})`);
        const lines = [
          `**${app_id}**, ${from} to ${to} (UTC), ${days} days with activity`,
          `- Installs: ${installs}${Number(unattributed) ? ` (${unattributed} with no attribution reported)` : ""}`,
          `- Average DAU: ${avgDau === null ? "n/a" : Number(avgDau).toFixed(1)}`,
          ...(retLines.length ? ["Retention of the cohorts installed in the range:", ...retLines] : ["- Retention: no cohorts in the range"]),
          `- Sessions per user per day: ${Number(users) > 0 ? (Number(sessions) / Number(users)).toFixed(2) : "n/a"}`,
          `- Ad revenue: ${money(ads)}; purchase revenue (validated or local): ${money(purchases)}`,
          `- ARPDAU: ${Number(userDays) > 0 ? money((Number(ads) + Number(purchases)) / Number(userDays)) : "n/a"}; payer conversion: ${ratio(payerDays, userDays)} of user-days`,
          ...telemetryLines(gaps?.rows ?? null),
          ...(suspects?.rows.length
            ? [
                `Warning: new installs on suspect app versions (version_installs_daily), possibly a release that does not report its own version:`,
                ...suspects.rows.map((r) => `- ${r[0]}: ${r[3]} installs on ${r[1]}, ${(SUSPECT_REASONS[String(r[2])] ?? (() => String(r[2])))(r)}${r[4] ? `; latest version ${r[4]}` : ""}`),
                "A telemetry gap the same day (telemetry_gaps_daily) points to the release behind it.",
              ]
            : []),
          "",
          "Ratios are ratios of sums over the range. Retention counts only finished days.",
        ];
        return text(lines.join("\n"));
      } catch (e) {
        return fail(`Query failed: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "live_events",
    {
      title: "Live events",
      description:
        "What a game has sent in the last minutes, read live (seconds old, no wait for the hourly metrics refresh): events by name and app version, when each was last seen, and any rejections by reason. Warns when a version sending is one of the game's fallback versions or below its minimum (game_config). Use it to check that a build or a test device is sending data.",
      inputSchema: {
        app_id: APP,
        minutes: z.number().int().min(1).max(1440).default(15).describe("How far back to look, in minutes (default 15, at most 1440)"),
        app_version: z.string().max(64).optional().describe("Only this app version, for example a debug build"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ app_id, minutes, app_version }) => {
      const p = { app: app_id, minutes, version: app_version ?? "" };
      // The counter tables themselves (not the dbt views), so this works before any metrics refresh.
      const scope = "app_id = {app:String} AND minute >= now() - toIntervalMinute({minutes:UInt32})";
      try {
        const [events, rejected, config] = await Promise.all([
          run(`SELECT app_version, event_name, sum(events) AS events, max(minute) AS last_seen_utc FROM aries.live_event_counts WHERE ${scope} AND ({version:String} = '' OR app_version = {version:String}) GROUP BY app_version, event_name ORDER BY app_version, events DESC`, p),
          run(`SELECT reason, sum(rejected) AS rejected, max(minute) AS last_seen_utc FROM aries.live_rejection_counts WHERE ${scope} GROUP BY reason ORDER BY rejected DESC`, p),
          // Older deployments have no version settings in game_config: no warning then.
          run("SELECT ifNull(fallback_versions, ''), ifNull(min_version, '') FROM game_config WHERE app_id = {app:String} LIMIT 1", { app: app_id }).catch(() => null),
        ]);
        const total = events.rows.reduce((n, r) => n + Number(r[2]), 0);
        const [fallbacks, minimum] = (config?.rows[0] ?? ["", ""]).map((v) => String(v ?? ""));
        const warnings = [...new Set(events.rows.map((r) => String(r[0])))].flatMap((v) => {
          const why = suspectVersion(v, fallbacks!, minimum!);
          return why ? [`- ${v}: ${why}`] : [];
        });
        const parts = [
          `**${app_id}**, last ${minutes} minutes${app_version ? `, version ${app_version}` : ""}: ${total} events received.`,
          total ? table(events.columns, events.rows) : "Nothing received in this window. Check that the build has Aries enabled, the collector endpoint and app key, and analytics consent (without it only sessions and purchases are sent).",
          ...(warnings.length ? [`Warning: suspect app versions are sending:\n${warnings.join("\n")}`] : []),
          rejected.rows.length ? `Rejected by the collector:\n${table(rejected.columns, rejected.rows)}` : "No rejections.",
          "Counts are of arrivals (duplicates not removed); minutes are UTC.",
        ];
        return text(parts.join("\n\n"));
      } catch (e) {
        return fail(`Query failed: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "display_names",
    {
      title: "Display names",
      description: "Readable names for a game's codes (items, currencies, ad placements, products, offers), from its catalog.",
      inputSchema: {
        app_id: APP,
        kind: z.enum(["item", "currency", "placement", "product", "offer"]).optional(),
        search: z.string().max(64).optional().describe("Only codes or names containing this text"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ app_id, kind, search }) => {
      try {
        const r = await run(
          "SELECT kind, code, display_name FROM catalog WHERE app_id = {app:String} AND ({kind:String} = '' OR kind = {kind:String}) " +
            "AND ({q:String} = '' OR positionCaseInsensitive(code, {q:String}) > 0 OR positionCaseInsensitive(display_name, {q:String}) > 0) ORDER BY kind, code LIMIT 500",
          { app: app_id, kind: kind ?? "", q: search ?? "" },
        );
        return text(table(r.columns, r.rows, r.rows.length >= 500));
      } catch (e) {
        return fail(`Query failed: ${(e as Error).message}`);
      }
    },
  );

  server.registerTool(
    "query_metrics",
    {
      title: "Query metrics (read-only SQL)",
      description:
        "Runs one read-only ClickHouse SQL query on the aries_metrics tables (see list_metrics) and returns up to 1000 rows as a table. Always filter by app_id and a date range. Raw events are not accessible.",
      inputSchema: { sql: z.string().min(1).max(8000).describe("One SELECT (or WITH ... SELECT) statement, ClickHouse dialect") },
      annotations: { readOnlyHint: true },
    },
    async ({ sql }) => {
      const problem = checkReadOnlySql(sql);
      if (problem) return fail(problem);
      try {
        const r = await run(sql.trim().replace(/;\s*$/, ""));
        return text(table(r.columns, r.rows, r.truncated));
      } catch (e) {
        return fail(`Query failed: ${(e as Error).message}`);
      }
    },
  );

  return server;
}
