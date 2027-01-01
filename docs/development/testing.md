# Testing

- **Unit suite (`npm test`):** Vitest tests under `test/unit/`.
- **Pack suite (`npm run test:pack`):** Bun tests packing the tarball, verifying contents, executable permissions on `bin/mcp.mjs`, zero runtime deps, no upstream payloads and self-contained bundles.
- **Host suite (`npm run test:host`):** Bun tests running inside the embedded OpenCode `2.6.7` host against the synthetic `test/fixtures/fake-pe.mjs` double and pinned synthetic tool list `test/fixtures/live-tools.json`, checking the declared tools, access rules, dynamic toolset loading, unknown tool refusal, effects on denial, scoped previews and exports, skills and commands, plus live `pe` `0.2.2` parity proof against a verified pinned installation. The qualification suite packs the candidate tarball, installs it into a clean directory, and runs that installed entry in the host for the 320-method inventory, wildcard `--direct` route and account-free routing beside another local renderer fixture. With a verified pinned installation it also runs the same packed host against a real blank-project synthetic scene for state readback, cancellation, restart and unknown tools; when the explicit local browser fixture variables `PSYCHOENGINE_NODE`, `PSYCHOENGINE_PLAYWRIGHT` and `CHROMIUM` point at existing local files with `PSYCHOENGINE_BROWSER_OFFLINE=1` (or `PSYCHOENGINE_OFFLINE=1`), `HEADLESS=1` and `PSYCHOENGINE_BROWSER_AUTO_INSTALL=0`, it captures a tiny silent scene through that isolated browser fixture without downloads. To verify the fixture with networking disabled, run the suite under `unshare -Urn bash -c 'ip link set lo up && exec bun test ./test/host/qualification.test.ts'` with those local variables set; the browser fixture check fails closed unless offline mode, headless mode and disabled automatic installation are explicit. Offline synthetic tests never probe a provider, credential or external host. Live proof tests are marked skipped when no verified pinned installation exists, and a skipped live test is not live proof; set `PSYCHOENGINE_REQUIRE_LIVE_PROOF=1` for the mandatory live-proof path, which fails unless a verified pinned `pe` `0.2.2` installation with matching `distribution.json` is found.
- **Contract gate (`npx plugin-kit check`):** T0, T1, docs check, forbidden scan, package rules, and bundle check.
- **Repository standards (`repo-check --local`, the `repo-check` CI job):** README sections and managed header, `AGENTS.md` baseline, CODEOWNERS, workflow pins and runners, and house style.

## Suites

| Suite | Runner | Covers |
| --- | --- | --- |
| `test/unit/binary.test.ts` | Vitest | version, doctor, browser and WebGPU parsing, binary resolution and probes |
| `test/unit/brand-guard.test.ts` | Vitest | brand guard and its self-test |
| `test/unit/commands.test.ts` | Vitest | doctor rendering, redaction and command text |
| `test/unit/docs-drift.test.ts` | Vitest | docs against the manifest, lockfile, links, nav and errors table |
| `test/unit/handlers.test.ts` | Vitest | status and report handlers, report building and formatting |
| `test/unit/lockfile.test.ts` | Vitest | cross-spawn floor and git+https contract resolution |
| `test/unit/manifest.test.ts` | Vitest | v2 contract manifest, pinned expansion, rules and confirmation, tool references |
| `test/unit/native.test.ts` | Vitest | pin parsing, signed release fixture verification, synthetic signature cases, archive entry safety and target verification |
| `test/unit/notice.test.ts` | Vitest | NOTICE verbatim licences and upstream attributions |
| `test/unit/options.test.ts` | Vitest | plugin option validation and defaults |
| `test/unit/repository-style.test.ts` | Vitest | README sections, package privacy and export usage |
| `test/unit/script-guard.test.ts` | Vitest | allow-by-default at all, mutating asks at ask-changes, read-only denial and `call` dispatch classification |
| `test/unit/runtime.test.ts` | Vitest | MCP starter runtime isolation (`BUN_BE_BUN`, `bunfig.toml`, `.env`), tampered-binary refusal, and honest `status` for failed and connecting servers |
| `test/unit/server.test.ts` | Vitest | MCP command flags, environment, server registration, spawn verification and synthetic warm-cache re-verification |
| `test/unit/skills.test.ts` | Vitest | skill parsing, budgets and registration |
| `test/unit/style.test.ts` | Vitest | British English, contractions and dash house style |
| `test/unit/tui.test.ts` | Vitest | TUI view formatting and keymap commands |
| `test/pack/pack.test.ts` | Bun | tarball contents, no upstream payloads and self-contained bundles |
| `test/host/psychoengine.test.ts` | Bun | embedded OpenCode 2.6.7 host, account-free setup, access enforcement, unknown tools and conflicts |
| `test/host/mcp.test.ts` | Bun | synthetic MCP tool list expansion through the plugin wrapper, toolset notifications, request keys, negative keyless, conflict and replay refusals, scoped output paths, preview and denial effects, and Fab acquire through direct and generic call routes with free reads and confirmed import preserved |
| `test/host/live.test.ts` | Bun | offline fake `pe` toolset parity plus live `pe` `0.2.2` proof for 317 operations and MCP, negative keyless, conflict and replay checks, read-only denial without effect, host read-only denial and warm-cache tamper proof; live tests skip without a verified pinned installation and fail under `PSYCHOENGINE_REQUIRE_LIVE_PROOF=1` |
| `test/host/qualification.test.ts` | Bun | packed candidate tarball installed into a clean directory and loaded in OpenCode 2.6.7: 320-method inventory, wildcard direct route, account-free routing beside another renderer fixture, and with a verified pinned installation and optional explicit local browser fixture a synthetic scene covering state readback, scoped captures, cancellation, restart and unknown tools |
| `test/host/routes.test.ts` | Bun | packed candidate tarball against independent reviewed route expectations for all 320 method IDs: guarded permission boundaries at all, ask-changes and read-only, safe positive and invalid synthetic transport probes, keyless refusals, restricted route policies, and unknown listed tool refusal |
| `test/host/skills.test.ts` | Bun | shipped skill registration in OpenCode 2.6.7 |

## Execution coverage

The 320-method inventory and wildcard checks prove the declaration and host tool IDs, not that every advertised operation executes. The qualification suite executes these safe routes on temporary fixtures, and the other host suites cover the permission matrix and synthetic MCP routes:

| Surface | Accepted probes | Refused probes |
| --- | --- | --- |
| Default MCP tools | `guide`, `search`, `describe`, `session_list`, `session_attach` and `call` | Unknown listed tools in the synthetic host, unknown raw MCP tools and unknown `call` operations |
| Safe `call` reads | `capabilities`, `schema.list`, `toolset.list`, `project.inspect`, `project.validate`, `project.files`, `job.list`, `scene.query` and `scene.plan` | Keyless and stale patches, request-key conflicts, and read-only `scene.patch` and `render.capture` with `capability_denied` |
| Temporary scene state and outputs | `scene.patch` with replay, actual marker and settings readback across restart, `build.create` with `job.wait`, two confined `film.preview` stills with equal tick, camera and resolution around a synthetic marker addition whose PNG pixels and digests differ, `script.submit` with `job.cancel` and `job.status` | Read-only denial leaves the revision, project files and preview directory unchanged |

`test/host/routes.test.ts` compares the installed tarball in OpenCode 2.6.7 against the independent reviewed expectations in `test/fixtures/route-expectations.json`. All 320 method IDs are checked for class and guarded permission boundaries at `all`, `ask-changes` and `read-only`. The route boundaries are 154 read operations plus `status` and `report` with accepted synthetic calls and rejected invalid calls, 104 safe non-read operations with synthetic state effects and keyless refusals in a disposable directory, 22 restricted read operations rejected before their handler with a session mismatch, 37 restricted non-read operations refused by the host read-only guard without reaching the transport, and the `call` dispatcher with positive read and write calls plus unknown operation and keyless refusals. An unclassified listed `mystery_tool` is reported and refused under `read-only`. Restricted routes are the Fab marketplace and provider routes, network service routes, native commands, arbitrary script execution, publish and package distribution routes, external registry routes, external library source routes, runtime provisioning and the external encoder route. These routes stay unexecuted for positive effects; only their permission and invalid-input boundaries are verified.

Unexercised live routes stay unclaimed until a reviewed fixture supplies safe inputs and effects: every `fab.*` operation including `fab.acquire` and `fab.import`, every `network.*` operation including `network.listen`, `plugin.package.publish`, `publish.plan`, `plugin.install` and `plugin.remove`, `registry.*`, every `native.*` operation including `native.run`, `script.run` and script jobs other than the bounded cancellation probe, destructive `*.remove` and `*.clear` operations, `session.close`, `export.web`, `render.export`, live accepted `render.capture` stills, film planning and master renders, audio, model, geometry, terrain, water, UI, runtime, live and diagnostic capture routes, and provider or package discovery routes. The browser fixture exercises only single-frame `film.preview` on a tiny blank synthetic project with an original marker; it does not cover video, audio, film masters, live browser profiles, user data or managed browser downloads. The local headless shell presents WebGPU canvas screenshots as blank white, so the visible fixture uses the engine's offscreen readback path and fails if the marker pixels are absent; the host `tested` field stays empty and the separate owner release, stock host and CI gates remain outside this suite.

## Live proof gate

Default CI runs offline unit, pack and synthetic host tests and leaves `capabilities.plugin.host.tested` empty. These tests make no real engine, host, provider or release qualification claim.

Set `PSYCHOENGINE_REQUIRE_LIVE_PROOF=1` to require the live proof suite. It fails unless it finds a local PsychoEngine `0.2.2` installation whose root contains `distribution.json` and matches the pinned target files, executable hash, distribution hash and version in `manifest/psychoengine.json`. Discovery preserves supported nonstandard layouts: `PSYCHOENGINE_BIN`, `ENGINE_HOME`, `PSYCHOENGINE_HOME`, `XDG_DATA_HOME`, the standard home prefix and the pinned install cache.

With a verified installation, the live proof tests check API and MCP parity, keyless refusal, stale-base conflict, identical replay, conflicting replay with a different argument, read-only grant denial with no revision or file effect, host read-only rule denial with no revision effect and a warm-cache tamper proof through `bin/mcp.mjs` using copied pinned files. Without `PSYCHOENGINE_REQUIRE_LIVE_PROOF=1` and without a verified installation, those tests are reported skipped and a skip is not live proof.

The tamper and warm-cache tests in `test/unit/native.test.ts` and `test/unit/server.test.ts` are synthetic only. They cover local hash verification and cache invalidation with synthetic files, not the pinned upstream distribution. A release or other qualification claim therefore requires the explicit live proof run against the real pinned installation and the separately authorised stock host gate. Until those pass, CI stays unqualified and `tested` remains empty.
