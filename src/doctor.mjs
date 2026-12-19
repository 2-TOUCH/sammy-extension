// Read-only health check for the paired companion.

import fs from "node:fs";
import { loadConfig, publicConfig } from "./config.mjs";
import { bodyHealth, bodyRequest } from "./body.mjs";

export async function runDoctor({
  root = process.cwd(),
  env = process.env,
  fetchImpl = fetch,
  timeoutMs = 5000,
} = {}) {
  const lines = [];
  let failures = 0;
  const add = (level, text) => {
    lines.push({ level, text });
    if (level === "fail") failures += 1;
  };

  const nodeMajor = Number(String(process.versions.node || "0").split(".")[0]);
  if (nodeMajor >= 20) {
    add("ok", `Node ${process.version}`);
  } else {
    add("fail", `Node ${process.version} (need 20+)`);
  }

  let config;
  try {
    config = loadConfig({ root, env });
  } catch (error) {
    add("fail", `config: ${error.message}`);
    return { ok: false, failures, lines };
  }

  const pub = publicConfig(config);
  add("info", `body URL: ${pub.bodyUrl}`);
  if (pub.tokenConfigured) {
    add("ok", `body token configured (${pub.tokenPreview})`);
  } else {
    add("warn", "no body token configured (set it in setup or SAMMY_EXTENSION_TOKEN)");
  }
  add("info", `manifest: ${pub.manifestUrl || "(not set)"}`);
  add(
    "info",
    `config file: ${pub.filePath}${fs.existsSync(pub.filePath) ? "" : " (not written yet)"}`,
  );

  try {
    const health = await bodyHealth({
      url: config.bodyUrl,
      timeoutMs,
      fetchImpl,
    });
    add("ok", `body reachable (${health.service || "sammy-body"})`);
  } catch (error) {
    add("fail", `body not reachable: ${error.message}`);
    add(
      "hint",
      "On the main Sammy machine, start Sammy with SAMMY_BODY_SERVER=1 and pair this companion with the same token.",
    );
    return { ok: false, failures, lines };
  }

  try {
    const ping = await bodyRequest({
      url: config.bodyUrl,
      token: config.token,
      action: "ping",
      timeoutMs,
      fetchImpl,
    });
    const result = ping.result || {};
    add(
      "ok",
      `authenticated ping ok (pid ${result.pid ?? "?"}, phase ${result.phase ?? "unknown"})`,
    );
  } catch (error) {
    add("fail", `ping failed: ${error.message}`);
    if (/token/i.test(error.message)) {
      add(
        "hint",
        "The body token does not match. Re-run setup with the token from the main Sammy machine.",
      );
    }
  }

  return { ok: failures === 0, failures, lines };
}

export function formatDoctor(report) {
  const labels = {
    ok: "[ok]  ",
    warn: "[warn]",
    fail: "[fail]",
    info: "      ",
    hint: "      hint: ",
  };
  return report.lines
    .map((line) => `${labels[line.level] || labels.info} ${line.text}`)
    .join("\n");
}
