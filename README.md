# Sammy Extension

Portable companion for [Sammy](https://github.com/2-TOUCH/sammy) — the thin
external/remote version for a USB thumb drive or a second machine.

This repository is **not the Sammy brain**. It does not contain or copy Sammy's
memory, personality, secrets, API keys, OpenCode session, or models. It is a
small Node.js client that pairs with the Sammy body endpoint running on the
main machine and exposes:

- a friendly setup wizard for pairing (`setup`)
- a body-bridge client for speak, notify, apps, audio, clipboard, desktop, and
  browser actions (`speak`, `notify`, `apps`, `audio`, `browser`, `desktop`,
  `clipboard`)
- read-only diagnostics (`doctor`)
- a SHA-256-verified release manifest updater (`update`), so a USB copy
  updates without `git pull`

All reasoning and data stay on the main Sammy machine. The companion only
sends authenticated body actions over HTTP. It has no npm runtime
dependencies.

## Requirements

- **Node.js 20+** on the machine running the companion (Node 22+ recommended).
- A running **Sammy** body endpoint on the main machine:
  - Start Sammy with the body server enabled, e.g. in PowerShell:

    ```powershell
    $env:SAMMY_BODY_SERVER = "1"
    $env:SAMMY_BODY_TOKEN = "<shared pairing token>"
    sammy
    ```

    If `SAMMY_BODY_TOKEN` is not set, Sammy creates an encrypted `body.token`
    secret on first use. Use the same value when pairing this companion.
  - The body endpoint listens on `127.0.0.1:4330` by default. From another
    machine, reach it through your own SSH tunnel or port forward, and enter
    that reachable URL in setup. Never expose the endpoint directly to the
    public internet.

## Quick start

1. Copy this repository folder to the USB drive (or clone it once).
2. Run the pairing wizard:

   ```powershell
   .\sammy-extension.cmd setup
   ```

   Or directly with Node:

   ```powershell
   node bin\sammy-extension.mjs setup
   ```

   The wizard asks for the body URL (default `http://127.0.0.1:4330`), the
   shared token, and the update manifest URL. It tests `/health` and an
   authenticated `ping`, then saves the pairing in `.sammy-extension/config.json`
   next to the app. That folder is git-ignored and travels with the USB drive.

3. Check the pairing:

   ```powershell
   .\sammy-extension.cmd doctor
   ```

4. Try a body action:

   ```powershell
   .\sammy-extension.cmd ping
   .\sammy-extension.cmd status
   .\sammy-extension.cmd speak '{"text":"Hello from Sammy"}'
   .\sammy-extension.cmd notify '{"title":"Sammy","text":"Task finished"}'
   .\sammy-extension.cmd audio get
   ```

On macOS/Linux use `./sammy-extension.sh` in place of `sammy-extension.cmd`.

### Non-interactive setup

Useful for provisioning or a scripted USB install:

```powershell
$env:SAMMY_EXTENSION_URL = "http://127.0.0.1:4330"
$env:SAMMY_EXTENSION_TOKEN = "<pairing token>"
node bin\sammy-extension.mjs setup --non-interactive
```

Or pass `--url`, `--token`, `--manifest-url`, and `--skip-test`. Avoid putting
the token on a shared command line; environment variables are better.

### Configuration and overrides

Local config lives in `.sammy-extension/config.json` and is ignored by git.
Environment variables override the file without changing it:

| Variable | Purpose |
| --- | --- |
| `SAMMY_EXTENSION_URL` (or `SAMMY_BODY_URL`) | Body endpoint URL |
| `SAMMY_EXTENSION_TOKEN` (or `SAMMY_BODY_TOKEN`) | Shared body token |
| `SAMMY_EXTENSION_MANIFEST_URL` | Update manifest URL |
| `SAMMY_EXTENSION_HOME` | Alternate folder that holds `.sammy-extension/` |

`config` prints the active settings with the token masked. The token is never
printed by `doctor`, `config`, or logs.

## Body actions

The command set mirrors Sammy's body bridge (`tools/body.mjs` on the main
machine):

```text
sammy-extension ping
sammy-extension status
sammy-extension speak '{"text":"Hello"}'
sammy-extension stop
sammy-extension notify '{"title":"Sammy","text":"..."}'
sammy-extension apps list|status|focus|open|close [json]
sammy-extension audio get|list|set|mute|unmute [json]
sammy-extension browser tabs|read|dom|open|click|fill|focus|close [json]
sammy-extension desktop [snapshot|active|windows]
sammy-extension clipboard get|set|clear [json]
```

Arguments are a single JSON object. For example:

```powershell
node bin\sammy-extension.mjs audio set '{"target":"system","level":35}'
node bin\sammy-extension.mjs browser open '{"url":"https://example.com"}'
node bin\sammy-extension.mjs clipboard get
```

## Updating without git

Release updates use `manifest.json` in this repository. Each entry lists a
safe app path under `bin/`, `src/`, `package.json`, or the launchers, plus its
SHA-256 digest and size. The updater:

1. fetches the manifest,
2. compares its semantic version with the local `package.json`,
3. downloads every listed file into a staging folder,
4. verifies size and SHA-256 for every file, and only then
5. replaces the local files.

Check, preview, and apply:

```powershell
.\sammy-extension.cmd update --check
.\sammy-extension.cmd update --dry-run
.\sammy-extension.cmd update
```

By default the manifest URL is
`https://raw.githubusercontent.com/2-TOUCH/sammy-extension/main/manifest.json`.
Override it with `--manifest`, config, or `SAMMY_EXTENSION_MANIFEST_URL`.

Release maintainers bump `package.json` and run:

```powershell
npm run manifest
```

This regenerates `manifest.json` from the included files. `npm test` fails if
the committed manifest is stale, if a digest is wrong, or if an update tries
to write outside the allowed app payload.

## Development

No install step is needed (no runtime dependencies):

```powershell
npm test
```

Tests cover config masking, body authentication and action parsing, manifest
validation (including path traversal rejection), checksum-verified updates,
and the CLI.

## Security notes

- `.sammy-extension/`, `data/`, `.env*`, tokens, logs, and staging files are
  git-ignored. Never commit a real pairing config or token.
- The updater refuses absolute paths, traversal (`..`), and files outside the
  app payload before copying anything.
- The companion never accepts shell or file-path actions from the network; it
  is a client of the main machine's body endpoint, which validates actions and
  binds to loopback by default.

## License

MIT — see [LICENSE](LICENSE).
