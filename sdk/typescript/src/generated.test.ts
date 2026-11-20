import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateEvent } from "./generated/validate.js";

const examples = join(__dirname, "../../../spec/v0.1/examples");
const read = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const list = (dir: string) => readdirSync(join(examples, dir)).filter((f) => f.endsWith(".json"));

type Op = { op: "add" | "remove" | "replace"; path: string; value?: unknown };
function patch(doc: unknown, ops: Op[]): unknown {
  const out = structuredClone(doc) as Record<string, any>;
  for (const { op, path, value } of ops) {
    const keys = path.split("/").slice(1);
    const last = keys.pop()!;
    const parent = keys.reduce((n, k) => n[k], out);
    if (op === "remove") delete parent[last];
    else parent[last] = value;
  }
  return out;
}

describe("generated validator", () => {
  it.each(list("valid"))("accepts valid example %s", (file) => {
    const ok = validateEvent(read(join(examples, "valid", file)).event);
    expect(validateEvent.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  // The size limit is not a schema rule, so the oversized case is checked by the transport layer.
  it.each(list("invalid").filter((f) => !f.includes("oversized")))("rejects invalid example %s", (file) => {
    const doc = read(join(examples, "invalid", file));
    const base = read(join(examples, "invalid", doc.base)).event;
    expect(validateEvent(patch(base, doc.patch))).toBe(false);
  });

  it.each(list("genres"))("accepts every event of genre sequence %s", (file) => {
    for (const event of read(join(examples, "genres", file)).events) {
      expect(validateEvent(event)).toBe(true);
    }
  });
});
