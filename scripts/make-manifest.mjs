#!/usr/bin/env node
// Regenerate manifest.json from the files that make up a release.
//
// Run before committing a release: npm run manifest

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const INCLUDE_ROOTS = ["bin", "src"];
const INCLUDE_FILES = ["package.json", "sammy-extension.cmd", "sammy-extension.sh"];

function walk(directory, prefix) {
  const results = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === ".DS_Store" || entry.name.endsWith(".tmp")) continue;
    const abs = path.join(directory, entry.name);
    const rel = `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      results.push(...walk(abs, rel));
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results;
}

function sha256(buffer) {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const files = [];
for (const rel of INCLUDE_FILES) {
  if (fs.existsSync(path.join(ROOT, rel))) files.push(rel);
}
for (const dir of INCLUDE_ROOTS) {
  const abs = path.join(ROOT, dir);
  if (fs.existsSync(abs)) files.push(...walk(abs, dir));
}
files.sort();

const entries = files.map((rel) => {
  const bytes = fs.readFileSync(path.join(ROOT, ...rel.split("/")));
  return {
    path: rel,
    url: rel,
    sha256: sha256(bytes),
    size: bytes.length,
  };
});

const manifest = {
  schemaVersion: 1,
  channel: process.env.SAMMY_EXTENSION_CHANNEL || "stable",
  version: pkg.version,
  publishedAt: new Date().toISOString(),
  notes: process.env.SAMMY_EXTENSION_NOTES || "",
  files: entries,
};

fs.writeFileSync(
  path.join(ROOT, "manifest.json"),
  `${JSON.stringify(manifest, null, 2)}\n`,
);
process.stdout.write(
  `manifest.json: v${manifest.version}, ${entries.length} files\n`,
);
