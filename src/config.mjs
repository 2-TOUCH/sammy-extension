// Local companion configuration.
//
// The config lives under .sammy-extension/ next to the portable app (ignored
// by git), so it travels with the USB drive. Environment variables override
// the file for temporary or managed deployments.

import fs from "node:fs";
import path from "node:path";

export const DEFAULT_BODY_URL = "http://127.0.0.1:4330";
export const DEFAULT_MANIFEST_URL =
  "https://raw.githubusercontent.com/2-TOUCH/sammy-extension/main/manifest.json";
export const CONFIG_DIR_NAME = ".sammy-extension";
export const CONFIG_FILE_NAME = "config.json";

export function configPath(root) {
  return path.join(root, CONFIG_DIR_NAME, CONFIG_FILE_NAME);
}

export function normalizeBaseUrl(value) {
  const raw = String(value || "").trim();
  if (!raw) return "";
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`invalid URL: ${raw}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("URL must use http or https");
  }
  return parsed.toString().replace(/\/+$/, "");
}

export function maskToken(token) {
  const value = String(token || "");
  if (!value) return "";
  if (value.length <= 8) return "***";
  return `${value.slice(0, 4)}...${value.slice(-4)}`;
}

export function loadConfig({ root = process.cwd(), env = process.env } = {}) {
  const filePath = configPath(root);
  let file = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      file = parsed;
    }
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw new Error(`config read failed: ${error.message}`);
    }
  }
  const bodyUrl =
    env.SAMMY_EXTENSION_URL || env.SAMMY_BODY_URL || file.bodyUrl || DEFAULT_BODY_URL;
  const token =
    env.SAMMY_EXTENSION_TOKEN || env.SAMMY_BODY_TOKEN || file.token || "";
  const manifestUrl =
    env.SAMMY_EXTENSION_MANIFEST_URL ||
    file.manifestUrl ||
    DEFAULT_MANIFEST_URL;
  return {
    bodyUrl: normalizeBaseUrl(bodyUrl),
    token: String(token || ""),
    manifestUrl: String(manifestUrl || "").trim(),
    autoUpdate: file.autoUpdate === true,
    filePath,
  };
}

export function publicConfig(config) {
  return {
    bodyUrl: config.bodyUrl,
    manifestUrl: config.manifestUrl,
    tokenConfigured: Boolean(config.token),
    tokenPreview: maskToken(config.token),
    autoUpdate: Boolean(config.autoUpdate),
    filePath: config.filePath,
  };
}

export function saveConfig({
  root = process.cwd(),
  bodyUrl = DEFAULT_BODY_URL,
  token = "",
  manifestUrl = DEFAULT_MANIFEST_URL,
  autoUpdate = false,
} = {}) {
  const normalizedUrl = normalizeBaseUrl(bodyUrl) || DEFAULT_BODY_URL;
  const normalizedManifest = String(manifestUrl || "").trim() || DEFAULT_MANIFEST_URL;
  const filePath = configPath(root);
  const payload = {
    schemaVersion: 1,
    bodyUrl: normalizedUrl,
    token: String(token || ""),
    manifestUrl: normalizedManifest,
    autoUpdate: Boolean(autoUpdate),
  };
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(temp, 0o600);
  } catch {}
  fs.renameSync(temp, filePath);
  return { ...payload, filePath };
}
