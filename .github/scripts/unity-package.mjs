#!/usr/bin/env node
// Builds the Unity package that a release ships: a copy of sdk/unity without the .NET test
// project, with a .meta file for every file and folder.
//
// Unity ignores assets without a .meta file in packages installed from git or a tarball (they are
// read-only), so a release must carry them. GUIDs are derived from the package name and the path,
// so the same file keeps the same GUID in every release and references in games never break.
//
// Usage: node .github/scripts/unity-package.mjs <out-dir>
import { createHash } from "node:crypto";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

const src = new URL("../../sdk/unity/", import.meta.url).pathname;
const out = process.argv[2];
if (!out) {
  console.error("Usage: node .github/scripts/unity-package.mjs <out-dir>");
  process.exit(1);
}

// Development only: the .NET test project (run with `dotnet test`) and its build output.
const EXCLUDED = new Set(["DotNetTests"]);

rmSync(out, { recursive: true, force: true });
cpSync(src, out, {
  recursive: true,
  filter: (path) => {
    const rel = relative(src, path);
    return rel === "" || !EXCLUDED.has(rel.split(sep)[0]);
  },
});

const { name } = JSON.parse(readFileSync(join(out, "package.json"), "utf8"));
const guid = (rel) => createHash("md5").update(`${name}/${rel.split(sep).join("/")}`).digest("hex");

const tail = "  userData: \n  assetBundleName: \n  assetBundleVariant: \n";
function meta(rel, isDir) {
  const head = `fileFormatVersion: 2\nguid: ${guid(rel)}\n`;
  if (isDir) return `${head}folderAsset: yes\nDefaultImporter:\n  externalObjects: {}\n${tail}`;
  if (rel.endsWith(".cs")) {
    return `${head}MonoImporter:\n  externalObjects: {}\n  serializedVersion: 2\n  defaultReferences: []\n  executionOrder: 0\n  icon: {instanceID: 0}\n${tail}`;
  }
  if (rel.endsWith(".asmdef")) return `${head}AssemblyDefinitionImporter:\n  externalObjects: {}\n${tail}`;
  if (/\.(md|json|txt)$/.test(rel)) return `${head}TextScriptImporter:\n  externalObjects: {}\n${tail}`;
  return `${head}DefaultImporter:\n  externalObjects: {}\n${tail}`;
}

let written = 0;
function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (entry.endsWith(".meta")) continue;
    const path = join(dir, entry);
    const isDir = statSync(path).isDirectory();
    if (!existsSync(`${path}.meta`)) {
      writeFileSync(`${path}.meta`, meta(relative(out, path), isDir));
      written++;
    }
    if (isDir) walk(path);
  }
}
walk(out);
console.log(`${name}: package in ${out}, ${written} .meta files generated`);
