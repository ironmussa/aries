// Generates TypeScript types and a standalone validator from the Aries JSON Schemas.
//
// Usage: node scripts/generate.mjs [--check]
//   --check  fail if the generated files differ from what is committed.
//
// Outputs (do not edit by hand):
//   src/generated/schema-types.ts  envelope and per-event property types
//   src/generated/validate.js      standalone validator for event.json (no runtime Ajv)
//   src/generated/validate.d.ts    its type declaration

import { readFileSync, readdirSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";
import standaloneCode from "ajv/dist/standalone/index.js";

const SPEC_VERSION = "v0.1";
const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const schemaDir = resolve(pkgRoot, "../../spec", SPEC_VERSION, "schema");
const outDir = join(pkgRoot, "src/generated");
const check = process.argv.includes("--check");

const readJson = (p) => JSON.parse(readFileSync(p, "utf8"));
const common = readJson(join(schemaDir, "common.json"));
const envelope = readJson(join(schemaDir, "envelope.json"));
const eventFiles = readdirSync(join(schemaDir, "events")).filter((f) => f.endsWith(".json")).sort();
const events = eventFiles.map((f) => readJson(join(schemaDir, "events", f)));

const HEADER = `// Generated from spec/${SPEC_VERSION}/schema by scripts/generate.mjs. Do not edit.\n`;

// --- Types ---------------------------------------------------------------------

const NAMED_DEFS = { context: "Context", scalar: "Scalar", adFormat: "AdFormat" };

function resolveRef(ref) {
  const name = ref.split("#/$defs/")[1];
  if (!name || !common.$defs[name]) throw new Error(`unsupported $ref: ${ref}`);
  return name;
}

function literal(v) {
  return JSON.stringify(v);
}

function tsType(schema, indent = "") {
  if (schema.$ref) {
    const name = resolveRef(schema.$ref);
    return NAMED_DEFS[name] ?? tsType(common.$defs[name], indent);
  }
  if (schema.const !== undefined) return literal(schema.const);
  if (schema.enum) return schema.enum.map(literal).join(" | ");
  if (schema.anyOf) return schema.anyOf.map((s) => tsType(s, indent)).join(" | ");
  const types = Array.isArray(schema.type) ? schema.type : [schema.type];
  return types.map((t) => {
    switch (t) {
      case "string": return "string";
      case "integer":
      case "number": return "number";
      case "boolean": return "boolean";
      case "null": return "null";
      case "array": return `Array<${tsType(schema.items ?? {}, indent)}>`;
      case "object": return objectType(schema, indent);
      case undefined: return "unknown";
      default: throw new Error(`unsupported type: ${t}`);
    }
  }).join(" | ");
}

function objectType(schema, indent) {
  const props = schema.properties ?? {};
  const required = new Set(schema.required ?? []);
  const inner = indent + "  ";
  const lines = Object.entries(props).map(([key, sub]) => {
    const doc = sub.description ? `${inner}/** ${sub.description} */\n` : "";
    return `${doc}${inner}${key}${required.has(key) ? "" : "?"}: ${tsType(sub, inner)};`;
  });
  if (schema.additionalProperties && typeof schema.additionalProperties === "object") {
    lines.push(`${inner}[key: string]: ${tsType(schema.additionalProperties, inner)};`);
  } else if (schema.additionalProperties === undefined && lines.length === 0) {
    return "Record<string, unknown>";
  }
  return `{\n${lines.join("\n")}\n${indent}}`;
}

const pascal = (name) => name.split(/[._]/).map((p) => p[0].toUpperCase() + p.slice(1)).join("");

function generateTypes() {
  const out = [HEADER];
  out.push(`export type Scalar = string | number | boolean;`);
  out.push(`/** Game-defined attributes of a core event: flat, at most 20 snake_case keys. */`);
  out.push(`export type Context = { [key: string]: Scalar };`);
  out.push(`export type AdFormat = ${tsType(common.$defs.adFormat)};\n`);

  const env = envelope.properties;
  for (const key of ["time", "identity", "app", "device", "privacy", "geo", "state"]) {
    out.push(`export type Envelope${pascal(key)} = ${tsType(env[key])};\n`);
  }
  out.push(`/** Fields every Aries event carries. */`);
  out.push(`export interface Envelope<N extends string = string, P = Record<string, unknown>> {`);
  for (const key of Object.keys(env)) {
    const required = envelope.required.includes(key);
    let type;
    if (key === "event_name") type = "N";
    else if (key === "properties") type = "P";
    else if (["time", "identity", "app", "device", "privacy", "geo", "state"].includes(key)) type = `Envelope${pascal(key)}`;
    else type = tsType(env[key]);
    out.push(`  ${key}${required ? "" : "?"}: ${type};`);
  }
  out.push(`}\n`);

  const coreNames = [];
  for (const schema of events) {
    const name = schema.properties.event_name.const;
    if (!name) continue; // custom.json uses a pattern
    coreNames.push(name);
    out.push(`/** ${schema.description} */`);
    out.push(`export type ${pascal(name)}Properties = ${tsType(schema.properties.properties)};\n`);
  }
  out.push(`/** Properties of a custom.* event: scalars, arrays of scalars or objects of scalars. */`);
  out.push(`export type CustomProperties = { [key: string]: Scalar | Scalar[] | { [key: string]: Scalar } };\n`);

  out.push(`/** Properties by event name for every core and module event. */`);
  out.push(`export interface EventPropertiesMap {`);
  for (const name of coreNames) out.push(`  ${literal(name)}: ${pascal(name)}Properties;`);
  out.push(`}\n`);
  out.push(`export type CoreEventName = keyof EventPropertiesMap;`);
  out.push(`export type CustomEventName = \`custom.\${string}\`;`);
  out.push(`export const CORE_EVENT_NAMES: readonly CoreEventName[] = ${JSON.stringify(coreNames)};\n`);
  out.push(`/** Any Aries event. */`);
  out.push(`export type AriesEvent =\n  | { [N in CoreEventName]: Envelope<N, EventPropertiesMap[N]> }[CoreEventName]\n  | Envelope<CustomEventName, CustomProperties>;`);
  return out.join("\n") + "\n";
}

// --- Validator -----------------------------------------------------------------

const RUNTIME = `
function ucs2length(str) {
  let length = 0;
  for (const _ of str) length++;
  return length;
}
function equal(a, b) {
  if (a === b) return true;
  if (a && b && typeof a === "object" && typeof b === "object") {
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    const ka = Object.keys(a);
    if (ka.length !== Object.keys(b).length) return false;
    return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && equal(a[k], b[k]));
  }
  return a !== a && b !== b;
}
`;

function generateValidator() {
  const ajv = new Ajv2020({
    allErrors: true,
    strict: true,
    strictTypes: false,
    strictRequired: false,
    code: { source: true, esm: true, lines: false },
  });
  ajv.addSchema(common).addSchema(envelope);
  for (const s of events) ajv.addSchema(s);
  const entry = readJson(join(schemaDir, "event.json"));
  ajv.addSchema(entry);
  let code = standaloneCode(ajv, { validateEvent: entry.$id });
  code = code
    .replace(/require\("ajv\/dist\/runtime\/ucs2length"\)\.default/g, "ucs2length")
    .replace(/require\("ajv\/dist\/runtime\/equal"\)\.default/g, "equal");
  if (/require\(/.test(code)) throw new Error("standalone validator still has a require() call");
  return `${HEADER}/* eslint-disable */\n${RUNTIME}\n${code}\n`;
}

const DTS = `${HEADER}export interface ValidationError {
  instancePath: string;
  keyword: string;
  message?: string;
  params: Record<string, unknown>;
}
export declare function validateEvent(data: unknown): boolean & { errors?: ValidationError[] | null };
export declare namespace validateEvent {
  let errors: ValidationError[] | null | undefined;
}
`;

// --- Write or check --------------------------------------------------------------

const files = {
  "schema-types.ts": generateTypes(),
  "validate.js": generateValidator(),
  "validate.d.ts": DTS,
};

let stale = [];
if (!check) mkdirSync(outDir, { recursive: true });
for (const [name, content] of Object.entries(files)) {
  const path = join(outDir, name);
  if (check) {
    if (!existsSync(path) || readFileSync(path, "utf8") !== content) stale.push(name);
  } else {
    writeFileSync(path, content);
  }
}
if (check) {
  if (stale.length) {
    console.error(`Generated files are out of date with spec/${SPEC_VERSION}/schema: ${stale.join(", ")}`);
    console.error("Run: npm run generate --workspace @aries/sdk");
    process.exit(1);
  }
  console.log("Generated files are up to date.");
} else {
  console.log(`Wrote ${Object.keys(files).length} files to src/generated`);
}
