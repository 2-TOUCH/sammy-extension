// Interactive (and flag-driven) pairing wizard for the portable companion.

import readline from "node:readline/promises";
import { stdin as defaultInput, stdout as defaultOutput } from "node:process";
import {
  DEFAULT_BODY_URL,
  DEFAULT_MANIFEST_URL,
  loadConfig,
  maskToken,
  normalizeBaseUrl,
  saveConfig,
} from "./config.mjs";
import { bodyHealth, bodyRequest } from "./body.mjs";

export async function testPairing({ bodyUrl, token, fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  const health = await bodyHealth({ url: bodyUrl, fetchImpl, timeoutMs });
  const ping = await bodyRequest({
    url: bodyUrl,
    token,
    action: "ping",
    fetchImpl,
    timeoutMs,
  });
  return { health, ping };
}

function writeLine(output, text = "") {
  output.write(`${text}\n`);
}

async function ask(rl, output, label, fallback = "") {
  const suffix = fallback ? ` [${fallback}]` : "";
  const answer = String(await rl.question(`${label}${suffix}: `)).trim();
  return answer || fallback;
}

export async function runWizard({
  root = process.cwd(),
  env = process.env,
  fetchImpl = fetch,
  input = defaultInput,
  output = defaultOutput,
  options = {},
} = {}) {
  const existing = loadConfig({ root, env });
  const nonInteractive = options.nonInteractive === true;

  if (nonInteractive || !input.isTTY) {
    const bodyUrl = normalizeBaseUrl(
      options.url || existing.bodyUrl || DEFAULT_BODY_URL,
    );
    if (!bodyUrl) throw new Error("--url is required");
    const token = options.token ?? existing.token ?? "";
    const manifestUrl =
      String(options.manifestUrl || existing.manifestUrl || DEFAULT_MANIFEST_URL).trim();
    if (!options.skipTest) {
      const checked = await testPairing({
        bodyUrl,
        token,
        fetchImpl,
        timeoutMs: Number(options.timeoutMs) || 5000,
      });
      writeLine(
        output,
        `[ok] paired with Sammy body (${checked.ping.result?.phase || "ping ok"})`,
      );
    }
    const saved = saveConfig({
      root,
      bodyUrl,
      token,
      manifestUrl,
      autoUpdate: options.autoUpdate === true,
    });
    writeLine(output, `Saved pairing config: ${saved.filePath}`);
    return saved;
  }

  const rl = readline.createInterface({ input, output });
  try {
    writeLine(output, "");
    writeLine(output, "Sammy Extension setup");
    writeLine(
      output,
      "Pair this portable companion with the Sammy body endpoint on the main machine.",
    );
    writeLine(
      output,
      "The brain, memory, models, and API keys stay on the main Sammy machine.",
    );
    writeLine(output, "");

    let bodyUrl = "";
    for (let attempt = 0; attempt < 3 && !bodyUrl; attempt += 1) {
      const answer = await ask(
        rl,
        output,
        "Sammy body URL",
        options.url || existing.bodyUrl || DEFAULT_BODY_URL,
      );
      try {
        bodyUrl = normalizeBaseUrl(answer);
      } catch (error) {
        writeLine(output, `[warn] ${error.message}`);
      }
    }
    if (!bodyUrl) throw new Error("invalid body URL");

    const currentToken = options.token ?? existing.token ?? "";
    const tokenHint = currentToken
      ? `keep current (${maskToken(currentToken)})`
      : "enter token";
    const tokenAnswer = await ask(
      rl,
      output,
      `Body token (${tokenHint}; set SAMMY_EXTENSION_TOKEN to skip saving it here)`,
      "",
    );
    const token = tokenAnswer || currentToken;

    const manifestUrl = await ask(
      rl,
      output,
      "Update manifest URL",
      options.manifestUrl || existing.manifestUrl || DEFAULT_MANIFEST_URL,
    );

    let saveAnyway = true;
    if (options.skipTest) {
      writeLine(output, "[info] Skipping connection test (--skip-test).");
    } else {
      try {
        const checked = await testPairing({
          bodyUrl,
          token,
          fetchImpl,
          timeoutMs: Number(options.timeoutMs) || 5000,
        });
        writeLine(
          output,
          `[ok] paired with Sammy body (pid ${checked.ping.result?.pid ?? "?"}, phase ${checked.ping.result?.phase ?? "unknown"})`,
        );
      } catch (error) {
        writeLine(output, `[warn] connection test failed: ${error.message}`);
        writeLine(
          output,
          "Make sure Sammy is running with SAMMY_BODY_SERVER=1 and the token matches.",
        );
        const answer = await ask(rl, output, "Save the config anyway? [y/N]", "n");
        saveAnyway = /^(?:y|yes)$/i.test(answer);
      }
    }
    if (!saveAnyway) {
      writeLine(output, "Nothing saved.");
      return null;
    }

    const saved = saveConfig({
      root,
      bodyUrl,
      token,
      manifestUrl,
      autoUpdate: options.autoUpdate === true,
    });
    writeLine(output, "");
    writeLine(output, `Saved pairing config: ${saved.filePath}`);
    writeLine(output, "Next steps:");
    writeLine(output, "  sammy-extension doctor");
    writeLine(output, "  sammy-extension ping");
    writeLine(output, "  sammy-extension speak '{\"text\":\"Hello from Sammy\"}'");
    return saved;
  } finally {
    rl.close();
  }
}
