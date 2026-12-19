import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFile, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import test from "node:test";
import assert from "node:assert/strict";

import {
  loadConfig,
  publicConfig,
  saveConfig,
  normalizeBaseUrl,
} from "../src/config.mjs";
import { bodyHealth, bodyRequest, compactAction } from "../src/body.mjs";
import {
  compareVersions,
  loadManifest,
  parseManifest,
  updateFromManifest,
} from "../src/updater.mjs";

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function makeTempRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sammy-ext-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function withServer(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("config saves, reloads, and keeps the token out of public views", (t) => {
  const root = makeTempRoot(t);
  saveConfig({
    root,
    bodyUrl: "http://127.0.0.1:4330/",
    token: "abcdefghijklmnop",
    manifestUrl: "https://example.com/manifest.json",
  });
  const loaded = loadConfig({ root, env: {} });
  assert.equal(loaded.bodyUrl, "http://127.0.0.1:4330");
  assert.equal(loaded.token, "abcdefghijklmnop");
  assert.equal(loaded.manifestUrl, "https://example.com/manifest.json");

  const pub = publicConfig(loaded);
  assert.equal(pub.tokenConfigured, true);
  assert.equal(pub.tokenPreview, "abcd...mnop");
  assert.equal(JSON.stringify(pub).includes("abcdefghijklmnop"), false);

  const overridden = loadConfig({
    root,
    env: {
      SAMMY_EXTENSION_URL: "http://127.0.0.2:4330/",
      SAMMY_EXTENSION_TOKEN: "envtoken123456",
      SAMMY_EXTENSION_MANIFEST_URL: "https://example.org/m.json",
    },
  });
  assert.equal(overridden.bodyUrl, "http://127.0.0.2:4330");
  assert.equal(overridden.token, "envtoken123456");
  assert.equal(overridden.manifestUrl, "https://example.org/m.json");
});

test("normalizeBaseUrl rejects unsupported schemes", () => {
  assert.throws(() => normalizeBaseUrl("ftp://example.com"), /http or https/);
  assert.throws(() => normalizeBaseUrl("not a url"), /invalid URL/);
});

test("body client sends the token and surfaces auth errors", async () => {
  await withServer(
    async (req, res) => {
      if (req.method === "GET" && req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, service: "sammy-body" }));
        return;
      }
      if (req.method === "POST" && req.url === "/api/action") {
        const body = JSON.parse((await readRequestBody(req)).toString("utf8"));
        if (req.headers["x-sammy-body-token"] !== "secret-token") {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(
            JSON.stringify({ ok: false, error: "missing or invalid body token" }),
          );
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            action: body.action,
            result: { pid: 42, phase: "idle", echo: body.action, args: body.args },
          }),
        );
        return;
      }
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false, error: "not found" }));
    },
    async (base) => {
      const health = await bodyHealth({ url: base });
      assert.equal(health.service, "sammy-body");
      const pong = await bodyRequest({
        url: base,
        token: "secret-token",
        action: "ping",
      });
      assert.equal(pong.result.pid, 42);
      await assert.rejects(
        bodyRequest({ url: base, token: "wrong", action: "ping" }),
        /body token/,
      );
    },
  );

  assert.deepEqual(compactAction(["audio", "set", "35"]), {
    action: "audio.set",
    args: { level: 35 },
  });
  assert.deepEqual(compactAction(["speak", '{"text":"hi"}']), {
    action: "speak",
    args: { text: "hi" },
  });
});

test("version comparison and manifest validation reject unsafe updates", () => {
  assert.equal(compareVersions("0.2.0", "0.1.9"), 1);
  assert.equal(compareVersions("0.2.0", "0.2.0"), 0);
  assert.equal(compareVersions("0.2.0", "0.3.0"), -1);
  assert.equal(compareVersions("1.0.0", "1.0.0-beta.1"), 1);

  const valid = {
    schemaVersion: 1,
    version: "0.2.0",
    files: [{ path: "src/a.mjs", url: "src/a.mjs", sha256: "a".repeat(64), size: 1 }],
  };
  assert.equal(parseManifest(valid).files.length, 1);
  assert.equal(
    parseManifest(valid, { baseUrl: "https://example.com/main/manifest.json" }).files[0]
      .url,
    "https://example.com/main/src/a.mjs",
  );

  const badPaths = [
    "../evil.mjs",
    "/abs.mjs",
    "C:/Windows/evil.mjs",
    "src/../../evil.mjs",
    ".sammy-extension/config.json",
    "README.md",
  ];
  for (const badPath of badPaths) {
    assert.throws(
      () =>
        parseManifest({
          ...valid,
          files: [{ ...valid.files[0], path: badPath, url: badPath }],
        }),
      /unsafe update path|outside the app payload/,
      `expected ${badPath} to be rejected`,
    );
  }
  assert.throws(() => parseManifest({ ...valid, schemaVersion: 2 }), /schema/);
  assert.throws(
    () =>
      parseManifest({
        ...valid,
        files: [{ ...valid.files[0], sha256: "xyz" }],
      }),
    /invalid sha256/,
  );
  assert.throws(
    () =>
      parseManifest({
        ...valid,
        files: [valid.files[0], valid.files[0]],
      }),
    /duplicate/,
  );
});

test("manifest updater verifies files and replaces them only after all checks", async (t) => {
  const root = makeTempRoot(t);
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ name: "sammy-extension", version: "0.1.0" }),
  );
  fs.writeFileSync(path.join(root, "src", "hello.mjs"), "old\n");

  const releasePkg = Buffer.from(
    `${JSON.stringify({ name: "sammy-extension", version: "0.2.0" }, null, 2)}\n`,
  );
  const releaseSrc = Buffer.from("export const hello = 'v2';\n");
  const releaseFiles = [
    { path: "src/hello.mjs", url: "src/hello.mjs", bytes: releaseSrc },
    { path: "package.json", url: "package.json", bytes: releasePkg },
  ];

  await withServer(
    async (req, res) => {
      if (req.url === "/manifest.json") {
        const manifest = {
          schemaVersion: 1,
          channel: "stable",
          version: "0.2.0",
          publishedAt: "2026-12-20T00:00:00.000Z",
          notes: "test release",
          files: releaseFiles.map((file) => ({
            path: file.path,
            url: file.url,
            sha256: sha256(file.bytes),
            size: file.bytes.length,
          })),
        };
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(manifest));
        return;
      }
      const match = releaseFiles.find((file) => `/${file.url}` === req.url);
      if (match) {
        res.writeHead(200);
        res.end(match.bytes);
        return;
      }
      res.writeHead(404);
      res.end();
    },
    async (base) => {
      const manifestUrl = `${base}/manifest.json`;
      const parsed = await loadManifest({ manifestUrl });
      assert.equal(parsed.version, "0.2.0");

      const dry = await updateFromManifest({
        root,
        manifestUrl,
        dryRun: true,
      });
      assert.equal(dry.updated, false);
      assert.equal(dry.reason, "dry run");
      assert.equal(fs.readFileSync(path.join(root, "src", "hello.mjs"), "utf8"), "old\n");

      const result = await updateFromManifest({ root, manifestUrl });
      assert.equal(result.updated, true);
      assert.equal(result.from, "0.1.0");
      assert.equal(result.to, "0.2.0");
      assert.equal(
        fs.readFileSync(path.join(root, "src", "hello.mjs"), "utf8"),
        releaseSrc.toString("utf8"),
      );
      assert.equal(
        fs.readFileSync(path.join(root, "package.json"), "utf8"),
        releasePkg.toString("utf8"),
      );

      const again = await updateFromManifest({ root, manifestUrl });
      assert.equal(again.updated, false);
      assert.equal(again.reason, "already current");
    },
  );
});

test("manifest updater aborts on a checksum mismatch and leaves files untouched", async (t) => {
  const root = makeTempRoot(t);
  fs.mkdirSync(path.join(root, "src"), { recursive: true });
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ name: "sammy-extension", version: "0.1.0" }),
  );
  fs.writeFileSync(path.join(root, "src", "hello.mjs"), "original\n");

  await withServer(
    async (req, res) => {
      if (req.url === "/manifest.json") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            schemaVersion: 1,
            version: "0.3.0",
            files: [
              {
                path: "src/hello.mjs",
                url: "src/hello.mjs",
                sha256: sha256(Buffer.from("expected content")),
                size: Buffer.byteLength("expected content"),
              },
            ],
          }),
        );
        return;
      }
      if (req.url === "/src/hello.mjs") {
        res.writeHead(200);
        res.end("tampered content");
        return;
      }
      res.writeHead(404);
      res.end();
    },
    async (base) => {
      await assert.rejects(
        updateFromManifest({ root, manifestUrl: `${base}/manifest.json` }),
        /sha256 mismatch/,
      );
    },
  );
  assert.equal(
    fs.readFileSync(path.join(root, "src", "hello.mjs"), "utf8"),
    "original\n",
  );
  assert.match(
    fs.readFileSync(path.join(root, "package.json"), "utf8"),
    /0\.1\.0/,
  );
});

test("committed manifest matches the release files", () => {
  const manifestPath = path.join(ROOT, "manifest.json");
  assert.ok(fs.existsSync(manifestPath), "manifest.json is missing; run npm run manifest");
  const manifest = parseManifest(fs.readFileSync(manifestPath, "utf8"));
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  assert.equal(manifest.version, pkg.version);
  assert.ok(manifest.files.some((file) => file.path === "package.json"));
  for (const file of manifest.files) {
    const abs = path.join(ROOT, ...file.path.split("/"));
    assert.ok(fs.existsSync(abs), `manifest file missing: ${file.path}`);
    const bytes = fs.readFileSync(abs);
    assert.equal(
      sha256(bytes),
      file.sha256,
      `stale manifest digest for ${file.path}; run npm run manifest`,
    );
    if (file.size != null) assert.equal(bytes.length, file.size);
  }
});

test("CLI help and doctor work with an isolated config home", async (t) => {
  const help = spawnSync(
    process.execPath,
    [path.join(ROOT, "bin", "sammy-extension.mjs"), "--help"],
    { encoding: "utf8" },
  );
  assert.equal(help.status, 0);
  assert.match(help.stdout, /Sammy Extension/);
  assert.match(help.stdout, /setup/);

  const root = makeTempRoot(t);
  await withServer(
    async (req, res) => {
      if (req.method === "GET" && req.url === "/health") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, service: "sammy-body" }));
        return;
      }
      if (req.method === "POST" && req.url === "/api/action") {
        const body = JSON.parse((await readRequestBody(req)).toString("utf8"));
        if (req.headers["x-sammy-body-token"] !== "pair-token-123456") {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "missing or invalid body token" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            action: body.action,
            result: { pid: 7, phase: "idle" },
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    },
    async (base) => {
      saveConfig({
        root,
        bodyUrl: base,
        token: "pair-token-123456",
        manifestUrl: `${base}/manifest.json`,
      });
      const env = {
        ...process.env,
        SAMMY_EXTENSION_HOME: root,
        SAMMY_EXTENSION_TOKEN: "",
        SAMMY_BODY_TOKEN: "",
        SAMMY_EXTENSION_URL: "",
        SAMMY_BODY_URL: "",
      };
      const bin = path.join(ROOT, "bin", "sammy-extension.mjs");
      const doctor = await execFileAsync(process.execPath, [bin, "doctor"], {
        env,
        encoding: "utf8",
      });
      assert.match(doctor.stdout, /authenticated ping ok/);
      assert.equal(doctor.stdout.includes("pair-token-123456"), false);

      const config = await execFileAsync(process.execPath, [bin, "config"], {
        env,
        encoding: "utf8",
      });
      assert.equal(config.stdout.includes("pair-token-123456"), false);
      const parsed = JSON.parse(config.stdout);
      assert.equal(parsed.tokenConfigured, true);
      assert.equal(parsed.tokenPreview, "pair...3456");
    },
  );
});
