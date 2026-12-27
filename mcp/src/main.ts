#!/usr/bin/env node
/**
 * Aries MCP server.
 *
 *   aries-mcp            stdio: for an assistant running on the same machine (Claude Code, Codex)
 *   aries-mcp --http     Streamable HTTP on PORT (default 8080), at /mcp, for remote assistants
 *
 * Environment:
 *   ARIES_CLICKHOUSE_URL, ARIES_CLICKHOUSE_USER, ARIES_CLICKHOUSE_PASSWORD
 *       a read-only user: the `lightdash` user (role aries_reader) reads aries_metrics only
 *   ARIES_MCP_TOKEN      required with --http: clients send `Authorization: Bearer <token>`
 *   ARIES_MCP_MAX_ROWS   rows per query (default 1000)
 */
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { ClickHouse, type QueryRunner } from "./clickhouse.js";
import { createServer } from "./server.js";

function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") {
    console.error(`${name} is required`);
    process.exit(1);
  }
  return v;
}

/** Constant-time comparison of the bearer token. */
export function authorized(header: string | undefined, token: string): boolean {
  const given = Buffer.from(header?.startsWith("Bearer ") ? header.slice(7) : "");
  const want = Buffer.from(token);
  return given.length === want.length && timingSafeEqual(given, want);
}

async function readBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 1_000_000) throw new Error("request too large");
    chunks.push(c as Buffer);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : undefined;
}

/** Serves /healthz and, with the bearer token, /mcp. */
export function handler(db: QueryRunner, token: string) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    // Not `new URL()`: it throws on targets such as "//", and an error here ends the process.
    const path = (req.url ?? "/").split("?", 1)[0];
    if (path === "/healthz") {
      res.writeHead(200).end("ok");
      return;
    }
    if (path !== "/mcp") {
      res.writeHead(404).end();
      return;
    }
    if (!authorized(req.headers.authorization, token)) {
      res.writeHead(401, { "WWW-Authenticate": "Bearer" }).end();
      return;
    }
    // Stateless: a fresh server and transport per request, so any instance can serve any call.
    try {
      const body = req.method === "POST" ? await readBody(req) : undefined;
      const server = createServer(db);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (e) {
      if (!res.headersSent) res.writeHead(400, { "Content-Type": "application/json" }).end(JSON.stringify({ error: (e as Error).message }));
    }
  };
}

function main() {
  const db = new ClickHouse({
    url: env("ARIES_CLICKHOUSE_URL"),
    user: env("ARIES_CLICKHOUSE_USER", "lightdash"),
    password: env("ARIES_CLICKHOUSE_PASSWORD"),
    maxRows: Number(process.env.ARIES_MCP_MAX_ROWS ?? 1000),
  });

  if (!process.argv.includes("--http")) {
    void createServer(db).connect(new StdioServerTransport());
    return;
  }

  const token = env("ARIES_MCP_TOKEN");
  if (token.length < 24) {
    console.error("ARIES_MCP_TOKEN must be at least 24 characters");
    process.exit(1);
  }
  const port = Number(process.env.PORT ?? 8080);
  const http = createHttpServer(handler(db, token));
  // "::" also accepts IPv4 where the system has dual-stack sockets (Railway's private network
  // is IPv6); fall back to IPv4 only on hosts without IPv6.
  http.once("listening", () => {
    const a = http.address();
    console.log(`aries-mcp listening on ${typeof a === "object" && a ? `${a.address} port ${a.port}` : a}, path /mcp`);
  });
  http.once("error", (e: NodeJS.ErrnoException) => {
    if (e.code !== "EAFNOSUPPORT") throw e;
    http.listen(port, "0.0.0.0");
  });
  http.listen(port, "::");
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("/main.js")) main();
