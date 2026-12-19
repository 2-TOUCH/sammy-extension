// Command-line entry point for the portable Sammy companion.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, publicConfig } from "./config.mjs";
import {
  actionUsage,
  bodyRequest,
  compactAction,
} from "./body.mjs";
import { formatDoctor, runDoctor } from "./doctor.mjs";
import { currentVersion, updateFromManifest } from "./updater.mjs";
import { runWizard } from "./wizard.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function option(args, name, fallback = "") {
  const direct = args.indexOf(`--${name}`);
  if (direct >= 0 && args[direct + 1] && !args[direct + 1].startsWith("--")) {
    return args[direct + 1];
  }
  const prefixed = args.find((item) => item.startsWith(`--${name}=`));
  if (prefixed) return prefixed.slice(name.length + 3);
  return fallback;
}

function hasFlag(args, name) {
  return args.includes(`--${name}`);
}

export function usage() {
  return [
    "Sammy Extension - portable companion for Sammy (not the brain)",
    "",
    "Commands:",
    "  setup [--url URL] [--token TOKEN] [--manifest-url URL] [--skip-test] [--non-interactive]",
    "  doctor                    Check pairing config and reachability",
    "  config                    Show the current config with the token masked",
    "  update [--check] [--dry-run] [--manifest URL]",
    "  version",
    "",
    "Body actions:",
    actionUsage(),
  ].join("\n");
}

export async function runCli(
  argv = [],
  { env = process.env, root = "", fetchImpl = fetch } = {},
) {
  const appRoot =
    root ||
    (env.SAMMY_EXTENSION_HOME ? path.resolve(env.SAMMY_EXTENSION_HOME) : ROOT);
  const args = Array.isArray(argv) ? argv : [];
  const command = String(args[0] || "").trim().toLowerCase();
  if (!command || command === "help" || command === "--help" || command === "-h") {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  if (command === "--version" || command === "version") {
    process.stdout.write(`${currentVersion(appRoot)}\n`);
    return 0;
  }
  if (command === "setup") {
    await runWizard({
      root: appRoot,
      env,
      fetchImpl,
      options: {
        url: option(args, "url"),
        token: option(args, "token", undefined),
        manifestUrl: option(args, "manifest-url", ""),
        skipTest: hasFlag(args, "skip-test"),
        nonInteractive:
          hasFlag(args, "non-interactive") || !process.stdin.isTTY,
        autoUpdate: hasFlag(args, "auto-update"),
        timeoutMs: Number(option(args, "timeout", "5000")) || 5000,
      },
    });
    return 0;
  }
  if (command === "doctor") {
    const report = await runDoctor({ root: appRoot, env, fetchImpl });
    process.stdout.write(`${formatDoctor(report)}\n`);
    return report.ok ? 0 : 1;
  }
  if (command === "config") {
    const config = loadConfig({ root: appRoot, env });
    process.stdout.write(`${JSON.stringify(publicConfig(config), null, 2)}\n`);
    return 0;
  }
  if (command === "update") {
    const config = loadConfig({ root: appRoot, env });
    const manifestUrl = option(args, "manifest", config.manifestUrl);
    if (!manifestUrl) throw new Error("no manifest URL configured");
    const result = await updateFromManifest({
      root: appRoot,
      manifestUrl,
      fetchImpl,
      dryRun: hasFlag(args, "dry-run"),
      log: (line) => process.stderr.write(`${line}\n`),
    });
    if (hasFlag(args, "check")) {
      const available = result.reason !== "already current";
      process.stdout.write(
        `${available ? "Update available" : "Up to date"}: ${result.from} -> ${result.to}\n`,
      );
      return 0;
    }
    if (result.updated) {
      process.stdout.write(
        `Updated ${result.from} -> ${result.to} (${result.files.length} files)\n`,
      );
    } else if (result.reason === "dry run") {
      process.stdout.write(
        `Would update ${result.from} -> ${result.to}: ${result.files.join(", ")}\n`,
      );
    } else {
      process.stdout.write(`Already current (${result.from}).\n`);
    }
    return 0;
  }

  const config = loadConfig({ root: appRoot, env });
  const { action, args: actionArgs } = compactAction(args);
  const response = await bodyRequest({
    url: config.bodyUrl,
    token: config.token,
    action,
    args: actionArgs,
    fetchImpl,
  });
  process.stdout.write(
    `${JSON.stringify(response?.result ?? response, null, 2)}\n`,
  );
  return 0;
}
