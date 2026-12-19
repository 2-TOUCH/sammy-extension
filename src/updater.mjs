// Manifest-based self-update for the portable companion.
//
// USB companions must not depend on `git pull`. Releases are described by a
// small manifest.json listing each file, its URL (absolute, or relative to the
// manifest), and its SHA-256 digest. The updater downloads every file into a
// staging folder, verifies all hashes, and only then replaces files in place.
// It refuses absolute paths, traversal, and paths outside the app payload.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCHEMA_VERSION = 1;
const SAFE_PATH =
  /^(?:(?:bin|src)\/[A-Za-z0-9._/-]+|package\.json|sammy-extension\.cmd|sammy-extension\.sh)$/;
const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

function normalizeSafePath(raw) {
  const value = String(raw || "").trim().replace(/\\/g, "/");
  if (!value || value.startsWith("/") || /^[A-Za-z]:/.test(value)) {
    throw new Error(`unsafe update path: ${raw}`);
  }
  if (value.split("/").some((part) => !part || part === "." || part === "..")) {
    throw new Error(`unsafe update path: ${raw}`);
  }
  if (!SAFE_PATH.test(value)) {
    throw new Error(`update path is outside the app payload: ${value}`);
  }
  return value;
}

function resolveFileUrl(raw, baseUrl) {
  const value = String(raw || "").trim();
  if (!value) throw new Error("manifest file url is required");
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    const parsed = new URL(value);
    if (!["http:", "https:", "file:"].includes(parsed.protocol)) {
      throw new Error(`unsupported manifest URL scheme: ${parsed.protocol}`);
    }
    return parsed.toString();
  }
  if (!baseUrl) return value;
  return new URL(value, baseUrl).toString();
}

export function compareVersions(left, right) {
  const parse = (value) => {
    const match = SEMVER.exec(String(value || "").trim());
    if (!match) throw new Error(`invalid version: ${value}`);
    return {
      parts: [Number(match[1]), Number(match[2]), Number(match[3])],
      pre: match[4] || "",
    };
  };
  const a = parse(left);
  const b = parse(right);
  for (let i = 0; i < 3; i += 1) {
    if (a.parts[i] !== b.parts[i]) return a.parts[i] > b.parts[i] ? 1 : -1;
  }
  if (a.pre === b.pre) return 0;
  if (!a.pre) return 1;
  if (!b.pre) return -1;
  return a.pre.localeCompare(b.pre);
}

export function parseManifest(input, { baseUrl = "" } = {}) {
  const source = typeof input === "string" ? JSON.parse(input) : input;
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new Error("manifest must be a JSON object");
  }
  if (Number(source.schemaVersion) !== SCHEMA_VERSION) {
    throw new Error(`unsupported manifest schema: ${source.schemaVersion}`);
  }
  const version = String(source.version || "").trim();
  if (!SEMVER.test(version)) {
    throw new Error(`manifest version is invalid: ${source.version}`);
  }
  const files = Array.isArray(source.files) ? source.files : [];
  if (!files.length) throw new Error("manifest files list is empty");
  if (files.length > 500) throw new Error("manifest files list is too large");
  const seen = new Set();
  const normalized = files.map((entry) => {
    const filePath = normalizeSafePath(entry?.path);
    if (seen.has(filePath)) {
      throw new Error(`duplicate manifest path: ${filePath}`);
    }
    seen.add(filePath);
    const sha256 = String(entry?.sha256 || "").trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha256)) {
      throw new Error(`invalid sha256 for ${filePath}`);
    }
    const size =
      entry?.size == null ? null : Number(entry.size);
    if (size != null && (!Number.isInteger(size) || size < 0)) {
      throw new Error(`invalid size for ${filePath}`);
    }
    return {
      path: filePath,
      url: resolveFileUrl(entry?.url || filePath, baseUrl),
      sha256,
      size,
    };
  });
  return {
    schemaVersion: SCHEMA_VERSION,
    channel: String(source.channel || "stable"),
    version,
    publishedAt: String(source.publishedAt || ""),
    notes: String(source.notes || ""),
    files: normalized,
  };
}

export async function loadManifest({
  manifestUrl,
  fetchImpl = fetch,
  timeoutMs = 15000,
} = {}) {
  const raw = String(manifestUrl || "").trim();
  if (!raw) throw new Error("manifest URL is required");
  if (/^https?:/i.test(raw)) {
    const response = await fetchImpl(raw, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`manifest HTTP ${response.status}`);
    const text = await response.text();
    return parseManifest(text, { baseUrl: new URL(raw).toString() });
  }
  let filePath = raw;
  if (/^file:/i.test(raw)) filePath = fileURLToPath(raw);
  const text = fs.readFileSync(filePath, "utf8");
  const baseUrl = pathToFileURL(`${path.resolve(path.dirname(filePath))}${path.sep}`).toString();
  return parseManifest(text, { baseUrl });
}

export function currentVersion(root) {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(root, "package.json"), "utf8"),
    );
    return String(pkg.version || "0.0.0");
  } catch (error) {
    if (error.code === "ENOENT") return "0.0.0";
    throw new Error(`read package.json failed: ${error.message}`);
  }
}

async function downloadVerified({
  file,
  fetchImpl,
  timeoutMs,
  stagingRoot,
}) {
  const response = await fetchImpl(file.url, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`download failed for ${file.path}: HTTP ${response.status}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (file.size != null && bytes.length !== file.size) {
    throw new Error(
      `size mismatch for ${file.path}: expected ${file.size}, got ${bytes.length}`,
    );
  }
  const digest = crypto.createHash("sha256").update(bytes).digest("hex");
  if (digest !== file.sha256) {
    throw new Error(`sha256 mismatch for ${file.path}`);
  }
  const staged = path.join(stagingRoot, ...file.path.split("/"));
  fs.mkdirSync(path.dirname(staged), { recursive: true });
  fs.writeFileSync(staged, bytes);
  return bytes.length;
}

export async function updateFromManifest({
  root = process.cwd(),
  manifestUrl,
  fetchImpl = fetch,
  dryRun = false,
  timeoutMs = 30000,
  log = () => {},
} = {}) {
  const manifest = await loadManifest({ manifestUrl, fetchImpl });
  const from = currentVersion(root);
  const comparison = compareVersions(manifest.version, from);
  if (comparison <= 0) {
    return {
      updated: false,
      from,
      to: manifest.version,
      reason: "already current",
      files: [],
    };
  }
  if (dryRun) {
    return {
      updated: false,
      from,
      to: manifest.version,
      reason: "dry run",
      files: manifest.files.map((file) => file.path),
    };
  }

  const stagingRoot = path.join(
    root,
    ".sammy-extension",
    `update-staging-${process.pid}`,
  );
  fs.rmSync(stagingRoot, { recursive: true, force: true });
  try {
    for (const file of manifest.files) {
      log(`verify ${file.path}`);
      await downloadVerified({ file, fetchImpl, timeoutMs, stagingRoot });
    }
    const absRoot = path.resolve(root);
    for (const file of manifest.files) {
      const staged = path.join(stagingRoot, ...file.path.split("/"));
      const target = path.resolve(absRoot, ...file.path.split("/"));
      if (!target.startsWith(`${absRoot}${path.sep}`)) {
        throw new Error(`unsafe target path: ${file.path}`);
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const temp = `${target}.update-${process.pid}`;
      fs.writeFileSync(temp, fs.readFileSync(staged));
      try {
        fs.renameSync(temp, target);
      } catch {
        fs.rmSync(target, { force: true });
        fs.renameSync(temp, target);
      }
      log(`updated ${file.path}`);
    }
    return {
      updated: true,
      from,
      to: manifest.version,
      reason: "updated",
      notes: manifest.notes,
      files: manifest.files.map((file) => file.path),
    };
  } finally {
    fs.rmSync(stagingRoot, { recursive: true, force: true });
  }
}
