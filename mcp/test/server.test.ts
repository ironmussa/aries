import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { once } from "node:events";
import { createServer as createHttpServer } from "node:http";
import { connect as openSocket, type AddressInfo } from "node:net";
import { checkReadOnlySql, ClickHouse, type QueryRunner } from "../src/clickhouse";
import { createServer, suspectVersion, table, telemetryLines, versionKey } from "../src/server";
import { authorized, handler } from "../src/main";

/** Answers by matching SQL fragments; records every query and its parameters. */
function fakeDb(answers: [RegExp, unknown[][], string[]?][]) {
  const calls: { sql: string; params?: Record<string, string | number> }[] = [];
  const db: QueryRunner = {
    async query(sql, params) {
      calls.push({ sql, params });
      const hit = answers.find(([re]) => re.test(sql));
      if (!hit) throw new Error(`unexpected query: ${sql}`);
      return { columns: hit[2] ?? hit[1][0]?.map((_, i) => `c${i}`) ?? [], rows: hit[1], truncated: false };
    },
  };
  return { db, calls };
}

async function connect(db: QueryRunner) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer(db).connect(a);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(b);
  return client;
}
const textOf = (r: unknown) => ((r as { content: { text: string }[] }).content[0]!.text);

describe("tools", () => {
  it("lists every tool as read-only, with instructions for the assistant", async () => {
    const client = await connect(fakeDb([]).db);
    const tools = (await client.listTools()).tools;
    expect(tools.map((t) => t.name).sort()).toEqual(["display_names", "kpi_summary", "list_apps", "list_metrics", "live_events", "query_metrics"]);
    expect(tools.every((t) => t.annotations?.readOnlyHint === true)).toBe(true);
    expect(client.getInstructions()).toMatch(/ratios of sums/);
  });

  it("list_metrics explains a table with its official metric definitions", async () => {
    const client = await connect(fakeDb([]).db);
    const out = textOf(await client.callTool({ name: "list_metrics", arguments: { table: "retention" } }));
    expect(out).toContain("### retention");
    expect(out).toContain("${retained} / NULLIF(${cohort_installs}, 0)");
    const missing = await client.callTool({ name: "list_metrics", arguments: { table: "nope" } });
    expect(missing.isError).toBe(true);
  });

  it("list_metrics shows how many first attempts pacing excludes, per encounter", async () => {
    const client = await connect(fakeDb([]).db);
    for (const [table, metric] of [
      ["encounter_pacing_daily", "encounter_excluded_first_share"],
      ["encounter_by_version", "version_excluded_first_share"],
    ]) {
      const out = textOf(await client.callTool({ name: "list_metrics", arguments: { table } }));
      expect(out).toContain("excluded_first_attempts");
      expect(out).toContain("all_first_attempts");
      expect(out).toContain(metric);
      expect(out).toMatch(/above 50%/i);
    }
  });

  it("kpi_summary uses query parameters, ratios of sums, and excludes unfinished retention days from both sides", async () => {
    const { db, calls } = fakeDb([
      [/FROM installs/, [[15, 9]]],
      [/FROM daily_active_users/, [[10.5, 12]]],
      [/FROM retention/, [[1, 15, 5, 0], [7, 12, 2, 3], [30, 0, null, 12]]],
      [/FROM sessions_daily/, [[132, 120]]],
      [/FROM revenue_daily/, [[0.161, 8.97, 120, 2]]],
      [/FROM telemetry_gaps_daily/, [["2026-11-01", 3, 10, "too_few_installs"], ["2026-11-02", 20, 5, "gap"], ["2026-11-04", 10, 12, "ok"]]],
    ]);
    const client = await connect(db);
    const out = textOf(await client.callTool({ name: "kpi_summary", arguments: { app_id: "com.x'; DROP TABLE t; --", from: "2026-11-01", to: "2026-11-12" } }));
    expect(out).toContain("**Telemetry gaps on 1 of 2 judged days**: 2026-11-02 (5 of 20, 25.0%)");
    expect(out).toContain("Aries saw 17 of 30 network-reported installs (56.7%) on 2 judged days");
    expect(out).toContain("Installs: 15 (9 with no attribution reported)");
    expect(out).toContain("D1: 33.3% of 15 installs");
    expect(out).toContain("D7: 16.7% of 12 installs (3 more cohort days not finished yet, excluded)");
    expect(out).toContain("D30: not available yet");
    expect(out).not.toContain("D30: 0");
    expect(out).toContain("ARPDAU: $0.08");
    expect(out).toContain("payer conversion: 1.7% of user-days");
    for (const c of calls) {
      expect(c.sql).not.toContain("DROP");
      expect(c.params).toEqual({ app: "com.x'; DROP TABLE t; --", from: "2026-11-01", to: "2026-11-12" });
    }
  });

  it("live_events reports recent arrivals and rejections, filtered by version, with parameters", async () => {
    const { db, calls } = fakeDb([
      [/FROM aries\.live_event_counts/, [["2.3.0-debug", "attempt_end", 12, "2026-11-20 21:01:00"], ["2.3.0-debug", "session_start", 1, "2026-11-20 20:58:00"]], ["app_version", "event_name", "events", "last_seen_utc"]],
      [/FROM aries\.live_rejection_counts/, [["schema_violation", 2, "2026-11-20 21:00:00"]], ["reason", "rejected", "last_seen_utc"]],
    ]);
    const client = await connect(db);
    const out = textOf(await client.callTool({ name: "live_events", arguments: { app_id: "com.game", minutes: 30, app_version: "2.3.0-debug" } }));
    expect(out).toContain("last 30 minutes, version 2.3.0-debug: 13 events received");
    expect(out).toContain("| 2.3.0-debug | attempt_end | 12 |");
    expect(out).toContain("schema_violation");
    expect(calls[0]!.params).toEqual({ app: "com.game", minutes: 30, version: "2.3.0-debug" });
  });

  it("live_events explains what to check when nothing arrives", async () => {
    const client = await connect(fakeDb([[/FROM aries\.live_event_counts/, [], ["a"]], [/FROM aries\.live_rejection_counts/, [], ["a"]]]).db);
    const out = textOf(await client.callTool({ name: "live_events", arguments: { app_id: "com.game" } }));
    expect(out).toContain("last 15 minutes: 0 events received");
    expect(out).toContain("analytics consent");
    expect(out).toContain("No rejections.");
  });

  it("kpi_summary still answers when the telemetry gaps table is missing", async () => {
    const { db } = fakeDb([
      [/FROM installs/, [[1, 0]]],
      [/FROM daily_active_users/, [[1, 1]]],
      [/FROM retention/, []],
      [/FROM sessions_daily/, [[1, 1]]],
      [/FROM revenue_daily/, [[0, 0, 1, 0]]],
    ]);
    const out = await (await connect(db)).callTool({ name: "kpi_summary", arguments: { app_id: "a", from: "2026-11-01", to: "2026-11-02" } });
    expect(out.isError).toBeFalsy();
    expect(textOf(out)).toContain("Installs: 1");
    expect(textOf(out)).not.toContain("Telemetry");
  });

  it("kpi_summary warns about new installs on suspect versions, and says nothing when there are none", async () => {
    const answers: [RegExp, unknown[][], string[]?][] = [
      [/FROM installs/, [[12, 0]]],
      [/FROM daily_active_users/, [[3, 8]]],
      [/FROM retention/, []],
      [/FROM sessions_daily/, [[10, 10]]],
      [/FROM revenue_daily/, [[0, 0, 10, 0]]],
    ];
    const { db, calls } = fakeDb([
      ...answers,
      [/FROM version_installs_daily/, [["2026-11-11", "0.1.0", "fallback", 2, "2.10.0", null], ["2026-11-12", "2.0.0", "reappeared", 1, "2.10.0", 7], ["2026-11-12", "2.9.0", "reappeared", 1, "2.10.0", null]]],
    ]);
    const out = textOf(await (await connect(db)).callTool({ name: "kpi_summary", arguments: { app_id: "com.game", from: "2026-11-01", to: "2026-11-12" } }));
    expect(out).toContain("Warning: new installs on suspect app versions");
    expect(out).toContain("- 2026-11-11: 2 installs on 0.1.0, a fallback version (the build may not be reporting its own); latest version 2.10.0");
    expect(out).toContain("- 2026-11-12: 1 installs on 2.0.0, an older version back after 7 days without installs");
    expect(out).toContain("2.9.0, an older version never installed before");
    expect(out).toContain("telemetry_gaps_daily");
    const suspects = calls.find((c) => /version_installs_daily/.test(c.sql))!;
    expect(suspects.sql).toMatch(/AND suspect /);
    expect(suspects.params).toEqual({ app: "com.game", from: "2026-11-01", to: "2026-11-12" });
    // No suspect rows, or no such table yet (an older deployment): no warning, the summary still answers.
    for (const extra of [[[/FROM version_installs_daily/, []]] as [RegExp, unknown[][]][], []]) {
      const quiet = textOf(await (await connect(fakeDb([...answers, ...extra]).db)).callTool({ name: "kpi_summary", arguments: { app_id: "com.game", from: "2026-11-01", to: "2026-11-12" } }));
      expect(quiet).toContain("Installs: 12");
      expect(quiet).not.toContain("Warning");
    }
  });

  it("live_events warns when a fallback or below-minimum version is sending", async () => {
    const { db, calls } = fakeDb([
      [/FROM aries\.live_event_counts/, [["0.1.0", "session_start", 4, "2026-11-20 21:01:00"], ["1.9.0", "session_start", 1, "2026-11-20 21:00:00"], ["2.10.0", "session_start", 9, "2026-11-20 21:01:00"]], ["app_version", "event_name", "events", "last_seen_utc"]],
      [/FROM aries\.live_rejection_counts/, [], ["reason"]],
      [/FROM game_config/, [["0.1.0;1.0", "2.0.0"]]],
    ]);
    const out = textOf(await (await connect(db)).callTool({ name: "live_events", arguments: { app_id: "com.game" } }));
    expect(out).toContain("Warning: suspect app versions are sending:");
    expect(out).toContain("- 0.1.0: a fallback version");
    expect(out).toContain("- 1.9.0: below the game's minimum version 2.0.0");
    expect(out).not.toContain("- 2.10.0:");
    expect(calls.find((c) => /game_config/.test(c.sql))!.params).toEqual({ app: "com.game" });
  });

  it("kpi_summary rejects bad dates before querying", async () => {
    const { db, calls } = fakeDb([]);
    const client = await connect(db);
    expect((await client.callTool({ name: "kpi_summary", arguments: { app_id: "a", from: "2026-11-12", to: "2026-11-01" } })).isError).toBe(true);
    await expect(client.callTool({ name: "kpi_summary", arguments: { app_id: "a", from: "yesterday", to: "2026-11-01" } })).resolves.toMatchObject({ isError: true });
    expect(calls).toHaveLength(0);
  });

  it("query_metrics refuses writes before reaching the database, and reports database errors", async () => {
    const { db, calls } = fakeDb([[/^SELECT 1$/, [[1]], ["one"]]]);
    const client = await connect(db);
    for (const sql of ["DROP TABLE installs", "INSERT INTO installs VALUES (1)", "SELECT 1; DROP TABLE x", "SELECT 1 FORMAT CSV"]) {
      expect((await client.callTool({ name: "query_metrics", arguments: { sql } })).isError, sql).toBe(true);
    }
    expect(calls).toHaveLength(0);
    expect(textOf(await client.callTool({ name: "query_metrics", arguments: { sql: "SELECT 1;" } }))).toContain("| one |");
    const err = await client.callTool({ name: "query_metrics", arguments: { sql: "SELECT nope" } });
    expect(err.isError).toBe(true);
    expect(textOf(err)).toMatch(/Query failed/);
  });
});

describe("helpers", () => {
  it("summarizes telemetry gaps, judging only finished days with enough network installs", () => {
    expect(telemetryLines(null)).toEqual([]);
    expect(telemetryLines([])[0]).toMatch(/no ad spend loaded/);
    expect(telemetryLines([["2026-11-05", 4, 6, "too_few_installs"], ["2026-11-12", 30, 2, "day_not_finished"]])[0]).toMatch(/none judged \(2 days with spend/);
    expect(telemetryLines([["2026-11-05", 10, 12, "ok"]])[0]).toBe("- Telemetry gaps: none. Aries saw 12 of 10 network-reported installs (120.0%) on 1 judged day");
    expect(telemetryLines([["2026-11-07", 8, 0, "gap"]])[0]).toContain("2026-11-07 (0 of 8, 0.0%)");
  });

  it("orders versions as releases and flags them by the game's settings", () => {
    expect(versionKey("2.10.0")).toBeGreaterThan(versionKey("2.9.1"));
    expect(versionKey("2.9")).toBe(versionKey("2.9.0-debug"));
    expect(suspectVersion("1.0", "0.1.0;1.0", "")).toMatch(/fallback/);
    expect(suspectVersion("(unknown)", "", "")).toMatch(/fallback/);
    expect(suspectVersion("1.9.9", "", "2.0.0")).toMatch(/minimum version 2.0.0/);
    expect(suspectVersion("2.0.0", "0.1.0", "2.0.0")).toBeNull();
    expect(suspectVersion("1.0.0", "", "")).toBeNull();
  });

  it("formats tables and escapes pipes", () => {
    expect(table(["a", "b"], [[1, "x|y"]])).toBe("| a | b |\n| --- | --- |\n| 1 | x\\|y |");
    expect(table(["a"], [])).toBe("No rows.");
    expect(table(["a"], [[1]], true)).toMatch(/Only the first 1 rows/);
  });

  it("accepts only single read statements", () => {
    expect(checkReadOnlySql("with x as (select 1) select * from x")).toBeNull();
    expect(checkReadOnlySql("  SHOW TABLES")).toBeNull();
    expect(checkReadOnlySql("-- D1 by cohort\n/* note */ select 1")).toBeNull();
    expect(checkReadOnlySql("-- note\nALTER TABLE t DELETE WHERE 1")).toMatch(/Only read/);
    expect(checkReadOnlySql("ALTER TABLE t DELETE WHERE 1")).toMatch(/Only read/);
    expect(checkReadOnlySql("select 1 into outfile '/tmp/x'")).toMatch(/OUTFILE/);
  });

  it("checks the bearer token in constant time", () => {
    const t = "x".repeat(32);
    expect(authorized(`Bearer ${t}`, t)).toBe(true);
    expect(authorized(`Bearer ${t}y`, t)).toBe(false);
    expect(authorized(t, t)).toBe(false);
    expect(authorized(undefined, t)).toBe(false);
  });
});

describe("HTTP", () => {
  it("answers malformed request targets without a token, and keeps running", async () => {
    const db: QueryRunner = { query: async () => ({ columns: [], rows: [], truncated: false }) };
    const http = createHttpServer(handler(db, "a-token-of-at-least-24-chars")).listen(0, "127.0.0.1");
    await once(http, "listening");
    const { port } = http.address() as AddressInfo;
    // fetch normalizes the target, so write the request by hand.
    const status = async (target: string) => {
      const socket = openSocket(port, "127.0.0.1");
      socket.end(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`);
      let answer = "";
      for await (const chunk of socket) answer += chunk;
      return Number(answer.split(" ")[1]);
    };
    try {
      for (const target of ["//", "//[", "/\\", "//a:b/", "http://["]) expect(await status(target), target).toBe(404);
      expect(await status("/mcp?x=1")).toBe(401);
      expect(await status("/healthz?x=1")).toBe(200);
    } finally {
      http.close();
    }
  });

  it("sends limits that the SQL cannot change", async () => {
    let sent: URL | undefined;
    const db = new ClickHouse({
      url: "http://clickhouse.test", user: "u", password: "p",
      fetch: async (url) => {
        sent = url as URL;
        return new Response(JSON.stringify({ meta: [], data: [] }));
      },
    });
    await db.query("SELECT 1 SETTINGS max_execution_time = 0");
    expect(sent!.searchParams.get("readonly")).toBe("1"); // 2 would let SETTINGS override the rest
    expect(sent!.searchParams.get("max_execution_time")).toBe("15");
    expect(sent!.searchParams.get("max_result_rows")).toBe("1001");
  });
});
