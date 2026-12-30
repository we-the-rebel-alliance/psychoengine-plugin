# Changelog

## [0.0.6] - 2026-12-30

- **Unified documentation release:** moves the package version to plain `0.0.6`, aligns `README.md` to the canonical ten-section layout with top-level `Capabilities` and `Errors` sections, pins `reusable-plugin-ci.yml` to `b05dc2ef3d171ecce412b4bae157f82f879744ac`, updates release references to `v0.0.6`, rebuilds `dist/` and refreshes the conformance fixture.

## [0.0.5] - 2026-12-30

- **Contract `v0.8.3` and plain `0.0.5` release:** moves the package version to plain `0.0.5`, pins
  `@we-the-rebel-alliance/plugin-contract` to `v0.8.3` (commit `cccf84a31421717b335bde9f7d06bf86e5a863ec`), and rebuilds
  `dist/index.js`. Adopts v0.8.3 allow-by-default permissions: `access: "all"` allows every non-denied method by
  default, `ask-changes` asks before mutating methods, `read-only` denies mutating methods, and user OpenCode rules and
  a declared `effect: "deny"` always apply. Removes the stale `effect: "ask"` narrowing from every concrete method row
  and drops the removed `methodRequiresAsk`/forced-script reason hook, keeping only manifest-derived class refinement
  for the `call` dispatcher. Removes stale `#v0.0.0-beta*` pins from the README and docs, rewrites release references
  to plain `v0.0.5`, and updates the conformance fixture, NOTICE and generated configuration docs.
- **Sources and actions audit:** keeps `sources: []` and `actions: []`. This is intentionally a local-machine MCP
  pass-through tools-only plugin: all scene, project, film, asset and Fab state reads and writes belong to the pinned
  `pe mcp` server, which exposes 318 tools with its own request-key replay and preview operations, while the plugin
  owns only binary verification, MCP registration, `status`/`report` diagnostics, commands and skills. No provider
  snapshot API exists to back a `{ data, asOf }` source, and preview-then-commit actions would duplicate upstream
  preview operations and require new provider calls rather than a clean wrapper. The audit is documented in
  `docs/capabilities.md`.
- **Host and release pins:** keeps `capabilities.plugin.host` at OpenCode `2.6.7` with `tested: []` and keeps the
  reusable release workflow at `676c58ee37ae4d3661ffca68150f37bfe84adabc`.

## 0.0.0-beta.4 (2026-12-28)

- **Contract:** updates `plugin-contract` to `v0.0.0-beta.7` (`3a916c63`) and rebuilds `dist/index.js`.

## 0.0.0-beta.3 (2026-12-28)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.6, commit `c8fbd1b6d9af4bdb8459ef82f6979051c16aed23`.

## 0.0.0-beta.2 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.3, commit `adf52f959f68bab604d8a28c457f7d60a1517986`.
- Classify known read-only operations invoked through `psychoengine_call` as `read`; keep unknown operations, missing names, scripts, writes, exports, deletes, sends and shares at their stricter classes.
- Pin the shared release workflow in `.github/workflows/release.yml` to commit `676c58ee37ae4d3661ffca68150f37bfe84adabc`.

## 0.0.0-beta.1 (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.2, commit `e6eb2d0715665d27fbe5f921171c5de224d2c3bd`.
- Fall back to OpenCode's built-in runtime (with `--config=/dev/null`, `--no-env-file`, and `BUN_BE_BUN=1` stripped before spawning `pe`) when Node is not on `PATH`; report `error` when neither runtime is available.
- `status` reports a failed MCP server with its reason and a connecting server as `the server is still connecting`.

## 0.0.0-beta (2026-12-27)

- **Contract:** moves to `plugin-contract` v0.0.0-beta.1, commit `db6f0b6c3d407022e0ec8527df9063589a33fc10`.
- Move the supported OpenCode baseline from `2.6.6` to `2.6.7`, keeping `tested` empty until binary proof exists.
- Classify `mcp:fab_acquire` and `mcp:network_listen` as `share` (alongside `mcp:plugin_package_publish`), keep `mcp:publish_plan` as `send`, derive `psychoengine_call` classes from the manifest, and prompt on `script_run`/`script_submit` (directly or through `call`) whose text contains `network.` or a `send`/`share` operation name (case-insensitively). Keep `mcp:fab_credits` as a read-only lookup with no claimed charge or credit price, keep other read-class Fab tools and the confirmed `fab.import` write, and keep `fab.acquire` in `mcp:call.operations`.
- Clarify skill references to the `"job.status"` operation and the `psychoengine_job_status` and `psychoengine_job_wait` tools.
- Remove dead helpers, obsolete assertions and unused exports, sharpen the tool and namespace descriptions, and align skill routing, configuration notes and docs with the pinned manifest.
- Move the manifest to wire version 2, exact OpenCode `2.6.6` support with `tested` empty, exact `2.6.6` developer package pins, and the neutral presentation v1 sidecar.
- Pin the reviewed concrete MCP expansion of 318 tools (317 operations plus `call`) with every non-read method carrying `effect: "ask"`. Declare no `mcp:*` wildcard row, so unclassified or new tools ask for confirmation under `all` and `ask-changes` and are refused under `read-only` until reviewed.
- Keep live `pe` `0.2.2` parity checks and the tracked upstream checksum fixtures. The live proof gate requires a verified pinned installation with matching `distribution.json`, checks keyless, conflict, replay, read-only denial and warm-cache tamper behaviour, is marked skipped when no verified installation exists and fails under `PSYCHOENGINE_REQUIRE_LIVE_PROOF=1` when it is absent. Default CI stays offline and unqualified with `tested` empty. Add offline synthetic coverage with `test/fixtures/fake-pe.mjs` and in-test signatures for tool list expansion, confirmation rules, scoped output paths, previews, unknown calls, denial with zero effects, account-free setup and skill references.
- Upgrade `plugin-contract` from `v0.10.0` (commit `2b82d278d07186852382fba26b51f974f3529466`) to the `v0.0.0-beta` prerelease, commit `06404083bb6a9f201e05c95410afefcbee0ca570`.
- Widen the contract-pin checks to accept a prerelease suffix, so a `v0.0.0-beta` tag matches the same assertion as a stable tag.
- Add the Public Suffix List notice that the conformance kit of the beta contract bundles, and keep the `zod` and `yaml` notices intact.

## 0.0.1 (2026-12-20)

- Export `presentation.v1.json` and the SVG and PNG icons for neutral and branded hosts.
- Pin `plugin-contract` `v0.10.0`, commit `2b82d278d07186852382fba26b51f974f3529466`.
- Check the connection metadata and exported artwork in the packed plugin.

## 0.0.0 (2026-12-19)

Initial release of `@we-the-rebel-alliance/psychoengine-plugin` on `plugin-contract` `v0.9.0`, OpenCode `2.6.4` and PsychoEngine `0.2.2`.

- Pin all four PsychoEngine `0.2.2` targets (`darwin-arm64`, `darwin-x64`, `linux-x64-gnu`, `win32-x64`) in `manifest/psychoengine.json` with release RSA-SHA256 signature, archive SHA-256, archive entry safety and runtime hash verification for `bin/pe`, `distribution.json` and the core player files.
- Re-verify `bin/pe`, `distribution.json` and `player_bg.wasm` on every MCP spawn in `bin/mcp.mjs`.
- Declare `status` and `report` through `plugin-contract/register`, classify the default `pe mcp` tools, all 317 registry operations and dynamic package tools under `mcp:*`, and enforce `all`, `ask-changes` and `read-only` access with `--grants read` and curated `--tools scene,project,schema` under `read-only`.
- Add `/psychoengine-status`, `/psychoengine-doctor`, `/psychoengine-install`, `/psychoengine-browser-install`, the `/psychoengine` TUI status dialogue, `pe doctor` and `pe browser status` reporting, and a live WebGPU availability probe.
- Adapt the upstream skill and reference guides under `skills/psychoengine/` with the neighbour rule for `baku` and zero upstream payloads in git or the npm tarball.
