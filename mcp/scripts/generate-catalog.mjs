// Generates src/generated/metrics.json from the dbt models' schema.yml, so the MCP server can
// explain every metric with its official definition. Usage: node scripts/generate-catalog.mjs [--check]
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const schema = parse(readFileSync(here("../../metrics/models/core/schema.yml"), "utf8"));
const out = here("../src/generated/metrics.json");

const models = schema.models.map((m) => ({
  name: m.name,
  description: m.description ?? "",
  columns: (m.columns ?? []).map((c) => {
    const col = { name: c.name };
    if (c.description) col.description = c.description;
    const metrics = c.meta?.metrics ?? {};
    const list = Object.entries(metrics).map(([name, def]) => ({
      name, type: def.type, label: def.label, ...(def.description ? { description: def.description } : {}), ...(def.sql ? { sql: def.sql } : {}),
    }));
    if (list.length) col.metrics = list;
    return col;
  }),
}));
const json = JSON.stringify({ source: "metrics/models/core/schema.yml", models }, null, 2) + "\n";

if (process.argv.includes("--check")) {
  let current = "";
  try { current = readFileSync(out, "utf8"); } catch {}
  if (current !== json) { console.error("src/generated/metrics.json is out of date: run npm run generate -w mcp"); process.exit(1); }
  console.log("Generated metrics catalog is up to date.");
} else {
  writeFileSync(out, json);
  console.log(`Wrote ${models.length} models to src/generated/metrics.json`);
}
