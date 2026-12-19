// Minimal client for Sammy's loopback body endpoint.
//
// The body endpoint is the existing HTTP surface exposed by Sammy's
// app/body_server.mjs. This companion sends one action per request with the
// shared body token and never exposes shell or arbitrary file-path actions.

import { normalizeBaseUrl } from "./config.mjs";

function parseJsonResponse(text, status) {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`body returned non-JSON (HTTP ${status})`);
  }
}

export async function bodyHealth({
  url,
  timeoutMs = 5000,
  fetchImpl = fetch,
} = {}) {
  const base = normalizeBaseUrl(url);
  if (!base) throw new Error("body URL is required");
  const response = await fetchImpl(`${base}/health`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = parseJsonResponse(await response.text(), response.status);
  if (!response.ok || data?.ok === false) {
    throw new Error(data?.error || `body health HTTP ${response.status}`);
  }
  return data;
}

export async function bodyRequest({
  url,
  token = "",
  action,
  args = {},
  timeoutMs = 30000,
  fetchImpl = fetch,
} = {}) {
  const base = normalizeBaseUrl(url);
  if (!base) throw new Error("body URL is required");
  const name = String(action || "").trim().toLowerCase();
  if (!name) throw new Error("action is required");
  const headers = { "content-type": "application/json" };
  if (token) headers["x-sammy-body-token"] = String(token);
  const response = await fetchImpl(`${base}/api/action`, {
    method: "POST",
    headers,
    body: JSON.stringify({ action: name, args }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = parseJsonResponse(await response.text(), response.status);
  if (!response.ok || data?.ok === false) {
    throw new Error(data?.error || `body HTTP ${response.status}`);
  }
  return data;
}

export function parseJsonArgs(text) {
  const value = String(text || "").trim();
  if (!value) return {};
  let parsed;
  try {
    parsed = JSON.parse(value);
  } catch (error) {
    throw new Error(`arguments must be JSON: ${error.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("arguments must be a JSON object");
  }
  return parsed;
}

export function compactAction(argv = []) {
  const first = String(argv[0] || "status").toLowerCase();
  const second = String(argv[1] || "").toLowerCase();
  if (["ping", "status"].includes(first) && !second) {
    return { action: first, args: {} };
  }
  if (first === "notify") {
    return { action: "notify", args: parseJsonArgs(argv.slice(1).join(" ")) };
  }
  if (first === "speak") {
    return { action: "speak", args: parseJsonArgs(argv.slice(1).join(" ")) };
  }
  if (first === "stop") {
    return { action: "stop_speech", args: {} };
  }
  if (first === "desktop") {
    return { action: "desktop", args: { mode: second || "snapshot" } };
  }
  if (first === "apps" || first === "audio" || first === "browser") {
    if (!second) throw new Error(`missing ${first} subcommand`);
    const action = `${first}.${second}`;
    const rest = argv.slice(2).join(" ").trim();
    if (first === "audio" && second === "set" && /^-?\d+(?:\.\d+)?$/.test(rest)) {
      return { action, args: { level: Number(rest) } };
    }
    return { action, args: parseJsonArgs(rest) };
  }
  if (first === "clipboard") {
    if (!second) throw new Error("missing clipboard subcommand");
    return {
      action: `clipboard.${second}`,
      args: parseJsonArgs(argv.slice(2).join(" ")),
    };
  }
  throw new Error(`unknown action: ${first}`);
}

export function actionUsage() {
  return [
    "  sammy-extension ping",
    "  sammy-extension status",
    "  sammy-extension speak '{\"text\":\"Hello\"}'",
    "  sammy-extension stop",
    "  sammy-extension notify '{\"title\":\"Sammy\",\"text\":\"...\"}'",
    "  sammy-extension apps list|status|focus|open|close [json]",
    "  sammy-extension audio get|list|set|mute|unmute [json]",
    "  sammy-extension browser tabs|read|dom|open|click|fill|focus|close [json]",
    "  sammy-extension desktop [snapshot|active|windows]",
    "  sammy-extension clipboard get|set|clear [json]",
  ].join("\n");
}
