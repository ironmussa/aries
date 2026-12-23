/** A read-only query runner. The production one talks to ClickHouse over HTTP. */
export interface QueryRunner {
  /** Runs one SELECT. `params` fill `{name:Type}` placeholders (never string concatenation). */
  query(sql: string, params?: Record<string, string | number>): Promise<{ columns: string[]; rows: unknown[][]; truncated: boolean }>;
}

export interface ClickHouseOptions {
  url: string; // for example http://clickhouse.railway.internal:8123
  user: string;
  password: string;
  database?: string;
  maxRows?: number;
  timeoutSeconds?: number;
  fetch?: typeof fetch;
}

/**
 * ClickHouse over HTTP, read-only. Safety does not rest on parsing SQL: the user should be one
 * whose role can only read aries_metrics (the `lightdash` user, role aries_reader), and every
 * request runs with a time limit and a row limit. readonly=1, not 2, is what makes those hold:
 * with 2, a SETTINGS clause in the SQL can turn them off.
 */
export class ClickHouse implements QueryRunner {
  private readonly maxRows: number;
  private readonly timeout: number;
  private readonly doFetch: typeof fetch;

  constructor(private readonly opts: ClickHouseOptions) {
    this.maxRows = opts.maxRows ?? 1000;
    this.timeout = opts.timeoutSeconds ?? 15;
    this.doFetch = opts.fetch ?? fetch;
  }

  async query(sql: string, params: Record<string, string | number> = {}) {
    const url = new URL(this.opts.url);
    const settings: Record<string, string> = {
      database: this.opts.database ?? "aries_metrics",
      readonly: "1",
      cancel_http_readonly_queries_on_client_close: "1", // do not outlive the abort below
      max_execution_time: String(this.timeout),
      max_result_rows: String(this.maxRows + 1),
      result_overflow_mode: "break",
      default_format: "JSONCompact",
      output_format_json_quote_64bit_integers: "0",
    };
    for (const [k, v] of Object.entries(settings)) url.searchParams.set(k, v);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(`param_${k}`, String(v));
    const res = await this.doFetch(url, {
      method: "POST",
      body: sql,
      headers: { Authorization: "Basic " + Buffer.from(`${this.opts.user}:${this.opts.password}`).toString("base64") },
      signal: AbortSignal.timeout((this.timeout + 5) * 1000),
    });
    const text = await res.text();
    if (!res.ok) throw new QueryError(cleanError(text));
    const body = JSON.parse(text) as { meta: { name: string }[]; data: unknown[][] };
    const truncated = body.data.length > this.maxRows;
    return { columns: body.meta.map((m) => m.name), rows: truncated ? body.data.slice(0, this.maxRows) : body.data, truncated };
  }
}

export class QueryError extends Error {}

/** ClickHouse error text without the stack trace and version noise. */
function cleanError(text: string): string {
  const m = text.match(/Code: \d+\. DB::Exception: ([\s\S]*?)(?: \(([A-Z_]+)\))?(?:\. \(|$)/);
  return (m ? `${m[1]!.trim()}${m[2] ? ` (${m[2]})` : ""}` : text.trim()).slice(0, 600);
}

const ALLOWED_START = /^\s*(with|select|show|describe|desc|explain)\b/i;
const LEADING_COMMENTS = /^(\s*(--[^\n]*(\n|$)|\/\*[\s\S]*?\*\/))*/;

/**
 * A first, friendly filter for SQL from the assistant: one read statement, no output
 * redirection. The database role is what enforces read-only access; this only gives clear
 * errors instead of permission failures.
 */
export function checkReadOnlySql(sql: string): string | null {
  const s = sql.trim().replace(/;\s*$/, "");
  if (!s) return "The query is empty.";
  if (s.includes(";")) return "Send one statement at a time.";
  if (!ALLOWED_START.test(s.replace(LEADING_COMMENTS, ""))) return "Only read queries are allowed (SELECT, WITH, SHOW, DESCRIBE, EXPLAIN).";
  if (/\binto\s+outfile\b|\bformat\s+[a-z]+\s*$/i.test(s)) return "Remove INTO OUTFILE / FORMAT: results are returned as a table.";
  return null;
}
