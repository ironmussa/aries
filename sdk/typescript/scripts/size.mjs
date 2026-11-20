// Bundles the production entry the way an app would and enforces two rules:
//   1. the minified, gzipped SDK stays within the size budget;
//   2. the development validator is not part of it.
import { build } from "esbuild";
import { gzipSync } from "node:zlib";

const BUDGET_BYTES = 15 * 1024;

const result = await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2020",
  write: false,
  metafile: true,
});
const code = result.outputFiles[0].contents;
const gz = gzipSync(code).length;
const inputs = Object.keys(result.metafile.inputs);

let failed = false;
if (inputs.some((p) => p.includes("generated/validate"))) {
  console.error("FAIL: the development validator is included in the production bundle");
  failed = true;
}
if (gz > BUDGET_BYTES) {
  console.error(`FAIL: ${gz} bytes gzipped, budget is ${BUDGET_BYTES}`);
  failed = true;
}
console.log(`@aries/sdk production bundle: ${code.length} bytes minified, ${gz} bytes gzipped (budget ${BUDGET_BYTES})`);
process.exit(failed ? 1 : 0);
