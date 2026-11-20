// Validates the Aries example events against the JSON Schemas.
//
// Usage: node tools/validate.mjs [version]                 (default version: v0.1)
//        node tools/validate.mjs v0.1 --file events.jsonl   validate one event per line
//
// - Every file in examples/valid must pass schema validation and the size limit.
// - Every file in examples/invalid is a valid base event plus an RFC 6902 JSON Patch;
//   the patched event must fail schema validation or the size limit.
// - Every event schema must be exercised by at least one valid example.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";

const MAX_EVENT_BYTES = 16 * 1024;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const version = process.argv[2] ?? "v0.1";
const fileArg = process.argv.indexOf("--file");
const schemaDir = join(root, version, "schema");
const examplesDir = join(root, version, "examples");

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));

function listJson(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return listJson(path);
    return name.endsWith(".json") ? [path] : [];
  }).sort();
}

// --- Schemas -----------------------------------------------------------------

const ajv = new Ajv2020({ allErrors: true, strict: true, strictTypes: false, strictRequired: false });
for (const path of listJson(schemaDir)) ajv.addSchema(readJson(path));
const validateEvent = ajv.getSchema(readJson(join(schemaDir, "event.json")).$id);

function check(event) {
  const errors = [];
  if (!validateEvent(event)) {
    for (const e of validateEvent.errors) {
      // if/then dispatch failures repeat the underlying error; skip the wrappers.
      if (e.keyword === "if") continue;
      errors.push(`${e.instancePath || "/"} ${e.message}${e.params?.additionalProperty ? `: ${e.params.additionalProperty}` : ""}`);
    }
  }
  const bytes = Buffer.byteLength(JSON.stringify(event), "utf8");
  if (bytes > MAX_EVENT_BYTES) errors.push(`event is ${bytes} bytes, above the ${MAX_EVENT_BYTES}-byte limit`);
  return errors;
}

if (fileArg > 0) {
  const lines = readFileSync(process.argv[fileArg + 1], "utf8").split("\n").filter((l) => l.trim());
  let bad = 0;
  lines.forEach((line, i) => {
    const errors = check(JSON.parse(line));
    if (errors.length) {
      bad++;
      console.log(`FAIL line ${i + 1}: ${errors.join("; ")}`);
    }
  });
  console.log(`${lines.length - bad}/${lines.length} events conform to Aries ${version}`);
  process.exit(bad ? 1 : 0);
}

// --- Minimal RFC 6902 JSON Patch (add, remove, replace) -------------------------

function applyPatch(doc, patch) {
  const out = structuredClone(doc);
  for (const { op, path, value } of patch) {
    const keys = path.split("/").slice(1).map((k) => k.replace(/~1/g, "/").replace(/~0/g, "~"));
    const last = keys.pop();
    const parent = keys.reduce((node, k) => {
      if (node == null || typeof node !== "object" || !(k in node)) throw new Error(`patch path not found: ${path}`);
      return node[k];
    }, out);
    if (op === "remove") {
      if (!(last in parent)) throw new Error(`cannot remove missing ${path}`);
      delete parent[last];
    } else if (op === "replace") {
      if (!(last in parent)) throw new Error(`cannot replace missing ${path}`);
      parent[last] = value;
    } else if (op === "add") {
      parent[last] = value;
    } else {
      throw new Error(`unsupported patch op: ${op}`);
    }
  }
  return out;
}

// --- Run -----------------------------------------------------------------------

let failures = 0;
const covered = new Set();
const report = (ok, name, message) => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${message ? `\n       ${message}` : ""}`);
};

console.log(`Aries ${version}: valid examples`);
for (const path of listJson(join(examplesDir, "valid"))) {
  const { event } = readJson(path);
  const errors = check(event);
  covered.add(event.event_name?.startsWith("custom.") ? "custom" : event.event_name);
  report(errors.length === 0, basename(path), errors.join("\n       "));
}

console.log(`\nAries ${version}: invalid examples (must be rejected)`);
for (const path of listJson(join(examplesDir, "invalid"))) {
  const { description, base, patch } = readJson(path);
  const event = applyPatch(readJson(resolve(dirname(path), base)).event, patch);
  const errors = check(event);
  report(errors.length > 0, basename(path), errors.length ? `rejected: ${errors[0]}` : `accepted, but should fail: ${description}`);
}

// Genre sequences: every event must be valid, and the sequence must respect the
// ordering rules a producer guarantees within one install.
function sequenceErrors(events) {
  const errors = [];
  const open = new Map(); // attempt_id -> index of attempt_start
  let current = null; // attempt in progress
  events.forEach((e, i) => {
    const at = `event ${i + 1} (${e.event_name})`;
    if (i > 0) {
      const prev = events[i - 1];
      if (e.seq !== prev.seq + 1) errors.push(`${at}: seq ${e.seq} does not follow ${prev.seq}`);
      if (e.identity.install_id !== prev.identity.install_id) errors.push(`${at}: install_id changes within the sequence`);
      if (e.time.client_ts < prev.time.client_ts) errors.push(`${at}: client_ts goes backwards`);
    }
    const id = e.identity.attempt_id;
    if (e.event_name === "attempt_start") {
      if (current) errors.push(`${at}: starts an attempt while ${current} is still open`);
      if (open.has(id)) errors.push(`${at}: attempt_id ${id} reused`);
      open.set(id, i);
      current = id;
    } else if (e.event_name === "attempt_end") {
      if (!open.has(id)) errors.push(`${at}: attempt_end without attempt_start for ${id}`);
      open.delete(id);
      current = null;
    } else if (current && id !== current) {
      errors.push(`${at}: created during attempt ${current} but carries attempt_id ${id ?? "none"}`);
    } else if (!current && id) {
      errors.push(`${at}: carries attempt_id ${id} outside an attempt`);
    }
  });
  for (const id of open.keys()) errors.push(`attempt ${id} has no attempt_end`);
  return errors;
}

console.log(`\nAries ${version}: genre sequences`);
for (const path of listJson(join(examplesDir, "genres"))) {
  const { events } = readJson(path);
  const errors = events.flatMap((e, i) => {
    covered.add(e.event_name?.startsWith("custom.") ? "custom" : e.event_name);
    return check(e).map((msg) => `event ${i + 1} (${e.event_name}): ${msg}`);
  });
  errors.push(...sequenceErrors(events));
  report(errors.length === 0, `${basename(path)} (${events.length} events)`, errors.join("\n       "));
}

console.log(`\nAries ${version}: schema coverage`);
for (const path of listJson(join(schemaDir, "events"))) {
  const name = basename(path, ".json");
  report(covered.has(name), `${name} has a valid example`);
}

console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
