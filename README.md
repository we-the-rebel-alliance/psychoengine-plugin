# PsychoEngine plugin for OpenCode

<!-- header:start -->
<!-- header:meta {"title":"PsychoEngine Plugin","tagline_1":"Agent-first WebGPU game engine via PsychoEngine for OpenCode.","tagline_2":"Scenes, Psychoscript, previews, film, diagnostics and browser authoring.","strip":"8 default MCP tools \u00b7 317 operations \u00b7 verified runtime \u00b7 WebGPU diagnostics","licence":"MIT","lang":"TypeScript","has_release":true} -->

<div align="center">

[![ci](https://github.com/we-the-rebel-alliance/psychoengine-plugin/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/we-the-rebel-alliance/psychoengine-plugin/actions/workflows/ci.yml)
[![docs](https://img.shields.io/badge/docs-mkdocs%20material-blue.svg)](https://we-the-rebel-alliance.github.io/psychoengine-plugin/)
[![release](https://img.shields.io/github/v/release/we-the-rebel-alliance/psychoengine-plugin?include_prereleases&label=release&logo=github)](https://github.com/we-the-rebel-alliance/psychoengine-plugin/releases)
[![licence](https://img.shields.io/badge/licence-MIT-yellow.svg)](LICENSE)
[![runtime](https://img.shields.io/badge/runtime-TypeScript-orange.svg)](#development)

</div>

```text
 ____                 _           _____             _
|  _ \ ___ _   _  ___| |__   ___ | ____|_ __   __ _(_)_ __   ___
| |_) / __| | | |/ __| '_ \ / _ \|  _| | '_ \ / _` | | '_ \ / _ \
|  __/\__ \ |_| | (__| | | | (_) | |___| | | | (_| | | | | |  __/
|_|   |___/\__, |\___|_| |_|\___/|_____|_| |_|\__, |_|_| |_|\___|
           |___/                              |___/

 ____  _             _
|  _ \| |_   _  __ _(_)_ __
| |_) | | | | |/ _` | | '_ \
|  __/| | |_| | (_| | | | | |
|_|   |_|\__,_|\__, |_|_| |_|
               |___/

   Agent-first WebGPU game engine via PsychoEngine for OpenCode.
   Scenes, Psychoscript, previews, film, diagnostics and browser authoring.
```

<div align="center">

**Agent-first WebGPU game engine via PsychoEngine for OpenCode. Scenes, Psychoscript, previews, film, diagnostics and browser authoring.**
8 default MCP tools · 317 operations · verified runtime · WebGPU diagnostics

[Docs](https://we-the-rebel-alliance.github.io/psychoengine-plugin/) · [Quickstart](#30-second-start) · [Contract](docs/reference/contract.md) · [Development](#development) · [Security](https://github.com/we-the-rebel-alliance/psychoengine-plugin/security/policy)

</div>

<!-- header:end -->

PsychoEngine gives an OpenCode agent an **agent-first WebGPU game engine** through JackShort's `pe` CLI and MCP server. The plugin pins the upstream PsychoEngine `0.2.2` release across four targets, verifies its RSA-SHA256 signature, archive digests and runtime files, re-verifies `bin/pe`, `distribution.json` and `player_bg.wasm` at every MCP spawn, classifies every registry operation under `plugin-contract`, and adds diagnostic commands and a TUI status dialogue.

An unofficial plugin. It is not affiliated with OpenCode or the PsychoEngine authors.

## What it does

- **Wires PsychoEngine into OpenCode.** Registers the `psychoengine` MCP server over stdio (`pe mcp`) with `guide`, `search`, `describe`, `session_open`, `session_list`, `session_attach`, `script_run` and the generic `call` dispatcher over all 317 operations listed by `pe api` in `0.2.2`.
- **Pins and verifies the external runtime.** `manifest/psychoengine.json` pins PsychoEngine `0.2.2` for `darwin-arm64`, `darwin-x64`, `linux-x64-gnu` and `win32-x64` by release signature, archive SHA-256 and the extracted hashes of `bin/pe`, `distribution.json` and the core player files. `bin/mcp.mjs` re-verifies `bin/pe`, `distribution.json` and `player_bg.wasm` at every spawn.
- **Keeps payloads out of git and npm.** No upstream binary, Wasm payload or browser runtime is committed or packed. Runtime downloads go to a user cache and are verified before use.
- **Applies truthful contract access rules.** Every registry operation has a class, so `access: "all" | "ask-changes" | "read-only"` is enforceable. PsychoEngine opts into `plugin.localMachine: true`, so under `all` ordinary local work follows the person's own permission rules, while the share-class `network_listen`, `plugin_package_publish` and `fab_acquire` and send-class `publish_plan` force a fresh question both directly and through `psychoengine_call`. Scripts containing `network.` or a `send`/`share` operation name (case-insensitively) also force a fresh question stating why; other scripts follow the person's own rules. Under `ask-changes` every non-read method asks and under `read-only` it is refused. `mcp:fab_acquire` is `share` with `effect: "ask"` and a `classifyMcpCall` forced question every time because Fab credit pricing, spend bounds, measured usage and licence authority are unverified. `fab.credits` stays a read-only `read` with no claimed charge or credit price. `call` and `script_run` are `admin` and never `read`. Under `read-only`, `pe mcp` receives `--grants read` and curated direct domains `scene,project,schema`. Tools outside the pinned concrete expansion are reported as unknown; the contract guard asks for confirmation under `all` and `ask-changes` and refuses them under `read-only` until reviewed.
- **Reports live diagnostics.** `status` answers the contract `STATUS_SCHEMA`; `report`, `/psychoengine-status`, `/psychoengine-doctor`, `/psychoengine-install`, `/psychoengine-browser-install` and the `/psychoengine` TUI dialogue surface `pe doctor` (`inventory.verified`, `player.ready`, `skillReady`), `pe browser status` (Node, Playwright, Chromium) and WebGPU availability.

## Contract

- **For:** driving PsychoEngine WebGPU game projects from OpenCode through `pe mcp`: scenes, Psychoscript, previews, film, diagnostics, browser authoring and background jobs.
- **Not for:** Blender .blend DCC, Cycles rendering, or offline physics/fluid bakes: use baku.
- **Publishes:** on each `v<version>` tag, a GitHub Release containing the packed npm tarball `we-the-rebel-alliance-psychoengine-plugin-<version>.tgz`, `conformance.json`, and `SHA256SUMS`. `v0.0.0-beta.1` is a beta release for OpenCode 2.6.7.
- **Consumes:** `@we-the-rebel-alliance/plugin-contract` `v0.0.0-beta.2`, `@opencode/plugin` `2.6.7`, and upstream `JackShort/PsychoEngine` `0.2.2` (`MIT`, pinned by signature and SHA-256 in `manifest/psychoengine.json`).
- **Run by:** OpenCode `2.6.7`, installed from a GitHub Release tag. Another version starts, and `status` reports it as untested.

### Connection display

Hosts can load `./package.json` and `./presentation.v1.json` from the installed package without starting the plugin.
Use `./icon.svg`, `./icon-128.png` or `./icon-256.png` for the plugin. Supply your own product name, logo and theme through
[the presentation API](https://github.com/we-the-rebel-alliance/plugin-contract/blob/v0.0.0-beta.2/docs/reference/presentation.md).
This plugin declares no separate account flow. Check service and local prerequisites before showing it as ready.

## Highlights

- Verified release signature, archive digests and archive entry safety in `scripts/pin.mjs`.
- Spawn-time SHA-256 verification of `bin/pe`, `distribution.json` and `player_bg.wasm`, or reuse of a verified matching install.
- Truthful access rules for all 318 concrete MCP tools (317 operations plus `call`): under `all`, ordinary local work follows the person's own rules while `send` and `share` operations (`network_listen`, `fab_acquire`, `plugin_package_publish`, `publish_plan`), `call` invoking them, and scripts referencing `network.` or a `send`/`share` operation force a fresh question; non-read tools ask under `ask-changes` and are refused under `read-only`, with confirmation for unclassified tools under `all` and `ask-changes` and refusal under `read-only`, and `--grants read` defence in depth at `read-only`.
- Diagnostic commands and TUI showing `pe doctor`, browser components and a live WebGPU probe.
- Zero accounts, zero runtime npm dependencies, self-contained `dist/index.js` and `dist/tui.js`.

## 30-second start

```sh
opencode plugin add github:we-the-rebel-alliance/psychoengine-plugin#v0.0.0-beta.1
opencode
```

Run `/psychoengine-status` to inspect your setup. Node is not needed: the plugin uses Node on `PATH` when available, and otherwise starts its MCP wrapper with OpenCode's own runtime. Under `access: "all"`, the plugin reuses a matching verified `pe` `0.2.2` or downloads and verifies the pinned release on first start. Under `ask-changes` or `read-only`, run `/psychoengine-install`. Run `/psychoengine-browser-install` when you need browser captures. PsychoEngine is local and account-free: there is no provider sign-in, and the plugin never asks for credentials.

## Documentation

- **Getting started:** [installation](docs/getting-started/installation.md) and [quick start](docs/getting-started/quick-start.md)
- **Guides:** [scenes and projects](docs/guides/scenes-and-projects.md) and [previews and diagnostics](docs/guides/previews-and-diagnostics.md)
- **Reference:** [contract](docs/reference/contract.md), [capabilities](docs/capabilities.md), [configuration](docs/configuration.md), [access](docs/reference/access.md), [commands](docs/reference/commands.md), [errors](docs/reference/errors.md), [security](docs/security.md), [accounts](docs/accounts.md), and [automations](docs/automations.md)
- **Development:** [architecture](docs/architecture.md), [testing](docs/development/testing.md), [CI](docs/development/ci.md), and [release](docs/development/release.md)

## Development

Node 24 and Bun `1.4.5+` for host and pack tests:

```sh
npm ci --ignore-scripts
npm run check
```

Regenerate the upstream pin and method classifications from a verified release:

```sh
node scripts/pin.mjs
```

Build the documentation site strictly with self-hosted fonts:

```sh
python3 -m venv .venv
.venv/bin/pip install -r docs/requirements.txt
.venv/bin/mkdocs build --strict
```

See [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md).

## Release

An annotated tag `v<version>` on a green commit of `master` starts the release workflow. It builds the conformance report from committed `dist/`, packs the tarball, computes `SHA256SUMS`, and creates the GitHub Release. Offline tests use synthetic doubles and make no live compatibility claim. The separate live `pe` `0.2.2` parity proof runs only against a verified pinned installation with matching `distribution.json` and is marked skipped otherwise; set `PSYCHOENGINE_REQUIRE_LIVE_PROOF=1` to make a missing verified installation fail. Neither path establishes host, provider or release qualification, and `tested` stays empty until a real stock engine proof is recorded.

## Licence

MIT for this plugin package; see [LICENSE](LICENSE) and [NOTICE](NOTICE). Upstream PsychoEngine is MIT by John Osman-Short and is not bundled. Node.js, Playwright Core and Chromium are provisioned separately by `pe browser install` and keep their own terms.

## Reference

### Capabilities

<!-- generated:capabilities -->
### Methods

| Method | Class | Accounts | Operations |
|---|---|---|---|
| `status` | read | none | none |
| `report` | read | none | none |
| `mcp:artifact_list` | read | none | `artifact.list` |
| `mcp:artifact_read` | read | none | `artifact.read` |
| `mcp:asset_import` | write | none | `asset.import` |
| `mcp:asset_inspect` | read | none | `asset.inspect` |
| `mcp:asset_list` | read | none | `asset.list` |
| `mcp:audio_inspect` | read | none | `audio.inspect` |
| `mcp:audio_remove` | delete | none | `audio.remove` |
| `mcp:audio_render` | write | none | `audio.render` |
| `mcp:audio_set` | write | none | `audio.set` |
| `mcp:battle_contributions` | read | none | `battle.contributions` |
| `mcp:battle_decisions` | read | none | `battle.decisions` |
| `mcp:battle_formation` | read | none | `battle.formation` |
| `mcp:battle_orders` | read | none | `battle.orders` |
| `mcp:battle_roster` | read | none | `battle.roster` |
| `mcp:battle_timeline` | read | none | `battle.timeline` |
| `mcp:battle_tune` | write | none | `battle.tune` |
| `mcp:battle_visibility` | write | none | `battle.visibility` |
| `mcp:branch_fork` | write | none | `branch.fork` |
| `mcp:branch_list` | read | none | `branch.list` |
| `mcp:branch_merge` | write | none | `branch.merge` |
| `mcp:build_create` | write | none | `build.create` |
| `mcp:build_list` | read | none | `build.list` |
| `mcp:build_plan` | read | none | `build.plan` |
| `mcp:build_verify` | read | none | `build.verify` |
| `mcp:call` | admin | none | `artifact.list`, `artifact.read`, `asset.import`, `asset.inspect`, `asset.list`, `audio.inspect`, `audio.remove`, `audio.render`, `audio.set`, `battle.contributions`, `battle.decisions`, `battle.formation`, `battle.orders`, `battle.roster`, `battle.timeline`, `battle.tune`, `battle.visibility`, `branch.fork`, `branch.list`, `branch.merge`, `build.create`, `build.list`, `build.plan`, `build.verify`, `capabilities`, `dependencies.compare`, `dependencies.edges`, `dependencies.impact`, `dependencies.list`, `dependencies.walk`, `describe`, `events.read`, `evidence.pin`, `export.web`, `fab.acquire`, `fab.contents`, `fab.credits`, `fab.files`, `fab.import`, `fab.inspect`, `fab.policy`, `fab.search`, `fab.sellers`, `fab.sources`, `film.audio`, `film.compare`, `film.diff`, `film.direct`, `film.encode`, `film.inspect`, `film.metrics`, `film.plan`, `film.preflight`, `film.preview`, `film.render`, `film.replay`, `film.resume`, `film.schedule`, `film.verify`, `geometry.collision`, `geometry.compound`, `geometry.convex`, `geometry.curve`, `geometry.fit`, `geometry.generate`, `geometry.inspect`, `geometry.instance`, `geometry.layer`, `geometry.layers`, `geometry.mesh`, `geometry.polygon`, `geometry.query`, `geometry.random`, `geometry.remove`, `geometry.residency`, `geometry.sample`, `geometry.scatter`, `geometry.sweep`, `gi.cost`, `gi.inspect`, `gi.measure`, `gpu.inspect`, `gpu.install`, `gpu.validate`, `grade.inspect`, `guide`, `job.cancel`, `job.list`, `job.status`, `job.wait`, `journey.inspect`, `kit.apply`, `kit.bundle`, `kit.describe`, `kit.generate`, `kit.list`, `kit.remove`, `level.clear`, `level.configure`, `level.inspect`, `level.members`, `level.remove`, `level.set`, `library.add`, `library.inspect`, `library.search`, `library.source`, `library.use`, `material.measure`, `models.assemble`, `models.cast`, `models.character`, `models.compatibility`, `models.inspect`, `models.match`, `models.mesh`, `models.pose`, `models.preflight`, `models.prepare`, `models.refinement`, `models.replace`, `models.swap`, `native.bake`, `native.inspect`, `native.install`, `native.remove`, `native.run`, `native.verify`, `navigation.check`, `navigation.clear`, `navigation.configure`, `navigation.inspect`, `navigation.path`, `navigation.prove`, `navigation.query`, `navigation.route`, `network.actors`, `network.advance`, `network.cancel`, `network.close`, `network.compare`, `network.disconnect`, `network.enqueue`, `network.export`, `network.flush`, `network.history`, `network.inject`, `network.input`, `network.inspect`, `network.join`, `network.link`, `network.listen`, `network.open`, `network.pause`, `network.play`, `network.query`, `network.reconnect`, `network.recording`, `network.services`, `network.verify`, `particles.inspect`, `physics.query`, `play.actors`, `play.bindings`, `play.inspect`, `plugin.animation.bind`, `plugin.animation.inspect`, `plugin.apply`, `plugin.bake`, `plugin.bind`, `plugin.budget`, `plugin.cook`, `plugin.deformation.inspect`, `plugin.documents`, `plugin.inspect`, `plugin.install`, `plugin.package.create`, `plugin.package.inspect`, `plugin.package.install`, `plugin.package.list`, `plugin.package.publish`, `plugin.package.remove`, `plugin.package.rollback`, `plugin.package.search`, `plugin.package.test`, `plugin.package.update`, `plugin.preflight`, `plugin.remove`, `plugin.run`, `plugin.subjects`, `plugin.swap`, `plugin.tools`, `prefab.define`, `prefab.instantiate`, `prefab.list`, `profile.compare`, `profile.measure`, `project.create`, `project.files`, `project.inspect`, `project.validate`, `publish.plan`, `reflection.inspect`, `registry.add`, `registry.list`, `registry.remove`, `render.capture`, `render.close`, `render.export`, `render.sweep`, `revision.diff`, `revision.list`, `revision.revert`, `route.list`, `route.play`, `rule.explain`, `run.cancel`, `run.events`, `run.forget`, `run.fork`, `run.input`, `run.inspect`, `run.intervene`, `run.interventions`, `run.measure`, `run.profile`, `run.query`, `run.recording`, `run.reload`, `run.restore`, `run.seek`, `run.snapshot`, `run.snapshots`, `run.start`, `run.step`, `run.stop`, `run.subscribe`, `run.until`, `run.wait`, `runtime.apply`, `runtime.attach`, `runtime.audio`, `runtime.audioCapture`, `runtime.audition`, `runtime.capture`, `runtime.close`, `runtime.detach`, `runtime.feel`, `runtime.input`, `runtime.list`, `runtime.open`, `runtime.poll`, `runtime.preflight`, `runtime.query`, `runtime.subscribe`, `runtime.trace`, `runtime.ui`, `runtime.window`, `scene.generate`, `scene.patch`, `scene.plan`, `scene.query`, `schema.describe`, `schema.list`, `script.read`, `script.run`, `script.submit`, `sdk.invoke`, `sdk.libraries`, `sdk.types`, `search`, `sequence.create`, `sequence.patch`, `sequence.read`, `sequence.sample`, `sequence.validate`, `session.attach`, `session.close`, `session.list`, `session.open`, `sky.inspect`, `state.diff`, `terrain.brush`, `terrain.configure`, `terrain.path`, `terrain.sample`, `toolset.list`, `toolset.load`, `toolset.refresh`, `toolset.schemas`, `toolset.unload`, `trace.explain`, `tx.commit`, `tx.stage`, `ui.bindings`, `ui.read`, `ui.reload`, `ui.schema`, `ui.set`, `ui.test`, `ui.transform`, `view.arm`, `view.buffer`, `view.capture`, `view.compare`, `view.diagnose`, `view.records`, `view.sheet`, `view.visibility`, `water.clear`, `water.configure`, `water.inspect`, `water.query`, `water.sample`, `workspace.import`, `workspace.status`, `workspace.sync` |
| `mcp:capabilities` | read | none | `capabilities` |
| `mcp:dependencies_compare` | read | none | `dependencies.compare` |
| `mcp:dependencies_edges` | read | none | `dependencies.edges` |
| `mcp:dependencies_impact` | read | none | `dependencies.impact` |
| `mcp:dependencies_list` | read | none | `dependencies.list` |
| `mcp:dependencies_walk` | read | none | `dependencies.walk` |
| `mcp:describe` | read | none | `describe` |
| `mcp:events_read` | read | none | `events.read` |
| `mcp:evidence_pin` | write | none | `evidence.pin` |
| `mcp:export_web` | export | none | `export.web` |
| `mcp:fab_acquire` | share | none | `fab.acquire` |
| `mcp:fab_contents` | read | none | `fab.contents` |
| `mcp:fab_credits` | read | none | `fab.credits` |
| `mcp:fab_files` | read | none | `fab.files` |
| `mcp:fab_import` | write | none | `fab.import` |
| `mcp:fab_inspect` | read | none | `fab.inspect` |
| `mcp:fab_policy` | read | none | `fab.policy` |
| `mcp:fab_search` | read | none | `fab.search` |
| `mcp:fab_sellers` | read | none | `fab.sellers` |
| `mcp:fab_sources` | read | none | `fab.sources` |
| `mcp:film_audio` | read | none | `film.audio` |
| `mcp:film_compare` | read | none | `film.compare` |
| `mcp:film_diff` | read | none | `film.diff` |
| `mcp:film_direct` | write | none | `film.direct` |
| `mcp:film_encode` | write | none | `film.encode` |
| `mcp:film_inspect` | read | none | `film.inspect` |
| `mcp:film_metrics` | read | none | `film.metrics` |
| `mcp:film_plan` | write | none | `film.plan` |
| `mcp:film_preflight` | read | none | `film.preflight` |
| `mcp:film_preview` | write | none | `film.preview` |
| `mcp:film_render` | write | none | `film.render` |
| `mcp:film_replay` | read | none | `film.replay` |
| `mcp:film_resume` | write | none | `film.resume` |
| `mcp:film_schedule` | read | none | `film.schedule` |
| `mcp:film_verify` | read | none | `film.verify` |
| `mcp:geometry_collision` | read | none | `geometry.collision` |
| `mcp:geometry_compound` | read | none | `geometry.compound` |
| `mcp:geometry_convex` | read | none | `geometry.convex` |
| `mcp:geometry_curve` | read | none | `geometry.curve` |
| `mcp:geometry_fit` | write | none | `geometry.fit` |
| `mcp:geometry_generate` | write | none | `geometry.generate` |
| `mcp:geometry_inspect` | read | none | `geometry.inspect` |
| `mcp:geometry_instance` | write | none | `geometry.instance` |
| `mcp:geometry_layer` | write | none | `geometry.layer` |
| `mcp:geometry_layers` | read | none | `geometry.layers` |
| `mcp:geometry_mesh` | read | none | `geometry.mesh` |
| `mcp:geometry_polygon` | read | none | `geometry.polygon` |
| `mcp:geometry_query` | read | none | `geometry.query` |
| `mcp:geometry_random` | read | none | `geometry.random` |
| `mcp:geometry_remove` | delete | none | `geometry.remove` |
| `mcp:geometry_residency` | write | none | `geometry.residency` |
| `mcp:geometry_sample` | read | none | `geometry.sample` |
| `mcp:geometry_scatter` | read | none | `geometry.scatter` |
| `mcp:geometry_sweep` | read | none | `geometry.sweep` |
| `mcp:gi_cost` | write | none | `gi.cost` |
| `mcp:gi_inspect` | write | none | `gi.inspect` |
| `mcp:gi_measure` | write | none | `gi.measure` |
| `mcp:gpu_inspect` | read | none | `gpu.inspect` |
| `mcp:gpu_install` | write | none | `gpu.install` |
| `mcp:gpu_validate` | read | none | `gpu.validate` |
| `mcp:grade_inspect` | read | none | `grade.inspect` |
| `mcp:guide` | read | none | `guide` |
| `mcp:job_cancel` | write | none | `job.cancel` |
| `mcp:job_list` | read | none | `job.list` |
| `mcp:job_status` | read | none | `job.status` |
| `mcp:job_wait` | read | none | `job.wait` |
| `mcp:journey_inspect` | read | none | `journey.inspect` |
| `mcp:kit_apply` | write | none | `kit.apply` |
| `mcp:kit_bundle` | read | none | `kit.bundle` |
| `mcp:kit_describe` | read | none | `kit.describe` |
| `mcp:kit_generate` | read | none | `kit.generate` |
| `mcp:kit_list` | read | none | `kit.list` |
| `mcp:kit_remove` | delete | none | `kit.remove` |
| `mcp:level_clear` | delete | none | `level.clear` |
| `mcp:level_configure` | write | none | `level.configure` |
| `mcp:level_inspect` | read | none | `level.inspect` |
| `mcp:level_members` | read | none | `level.members` |
| `mcp:level_remove` | delete | none | `level.remove` |
| `mcp:level_set` | write | none | `level.set` |
| `mcp:library_add` | write | none | `library.add` |
| `mcp:library_inspect` | read | none | `library.inspect` |
| `mcp:library_search` | read | none | `library.search` |
| `mcp:library_source` | write | none | `library.source` |
| `mcp:library_use` | write | none | `library.use` |
| `mcp:material_measure` | read | none | `material.measure` |
| `mcp:models_assemble` | write | none | `models.assemble` |
| `mcp:models_cast` | read | none | `models.cast` |
| `mcp:models_character` | read | none | `models.character` |
| `mcp:models_compatibility` | read | none | `models.compatibility` |
| `mcp:models_inspect` | read | none | `models.inspect` |
| `mcp:models_match` | read | none | `models.match` |
| `mcp:models_mesh` | read | none | `models.mesh` |
| `mcp:models_pose` | read | none | `models.pose` |
| `mcp:models_preflight` | read | none | `models.preflight` |
| `mcp:models_prepare` | write | none | `models.prepare` |
| `mcp:models_refinement` | write | none | `models.refinement` |
| `mcp:models_replace` | write | none | `models.replace` |
| `mcp:models_swap` | write | none | `models.swap` |
| `mcp:native_bake` | write | none | `native.bake` |
| `mcp:native_inspect` | read | none | `native.inspect` |
| `mcp:native_install` | write | none | `native.install` |
| `mcp:native_remove` | delete | none | `native.remove` |
| `mcp:native_run` | admin | none | `native.run` |
| `mcp:native_verify` | write | none | `native.verify` |
| `mcp:navigation_check` | read | none | `navigation.check` |
| `mcp:navigation_clear` | delete | none | `navigation.clear` |
| `mcp:navigation_configure` | write | none | `navigation.configure` |
| `mcp:navigation_inspect` | read | none | `navigation.inspect` |
| `mcp:navigation_path` | read | none | `navigation.path` |
| `mcp:navigation_prove` | read | none | `navigation.prove` |
| `mcp:navigation_query` | read | none | `navigation.query` |
| `mcp:navigation_route` | read | none | `navigation.route` |
| `mcp:network_actors` | read | none | `network.actors` |
| `mcp:network_advance` | write | none | `network.advance` |
| `mcp:network_cancel` | write | none | `network.cancel` |
| `mcp:network_close` | delete | none | `network.close` |
| `mcp:network_compare` | read | none | `network.compare` |
| `mcp:network_disconnect` | write | none | `network.disconnect` |
| `mcp:network_enqueue` | write | none | `network.enqueue` |
| `mcp:network_export` | export | none | `network.export` |
| `mcp:network_flush` | write | none | `network.flush` |
| `mcp:network_history` | read | none | `network.history` |
| `mcp:network_inject` | write | none | `network.inject` |
| `mcp:network_input` | write | none | `network.input` |
| `mcp:network_inspect` | read | none | `network.inspect` |
| `mcp:network_join` | write | none | `network.join` |
| `mcp:network_link` | write | none | `network.link` |
| `mcp:network_listen` | share | none | `network.listen` |
| `mcp:network_open` | write | none | `network.open` |
| `mcp:network_pause` | write | none | `network.pause` |
| `mcp:network_play` | write | none | `network.play` |
| `mcp:network_query` | read | none | `network.query` |
| `mcp:network_reconnect` | write | none | `network.reconnect` |
| `mcp:network_recording` | read | none | `network.recording` |
| `mcp:network_services` | read | none | `network.services` |
| `mcp:network_verify` | read | none | `network.verify` |
| `mcp:particles_inspect` | read | none | `particles.inspect` |
| `mcp:physics_query` | read | none | `physics.query` |
| `mcp:play_actors` | read | none | `play.actors` |
| `mcp:play_bindings` | read | none | `play.bindings` |
| `mcp:play_inspect` | read | none | `play.inspect` |
| `mcp:plugin_animation_bind` | write | none | `plugin.animation.bind` |
| `mcp:plugin_animation_inspect` | read | none | `plugin.animation.inspect` |
| `mcp:plugin_apply` | write | none | `plugin.apply` |
| `mcp:plugin_bake` | write | none | `plugin.bake` |
| `mcp:plugin_bind` | write | none | `plugin.bind` |
| `mcp:plugin_budget` | write | none | `plugin.budget` |
| `mcp:plugin_cook` | write | none | `plugin.cook` |
| `mcp:plugin_deformation_inspect` | read | none | `plugin.deformation.inspect` |
| `mcp:plugin_documents` | read | none | `plugin.documents` |
| `mcp:plugin_inspect` | read | none | `plugin.inspect` |
| `mcp:plugin_install` | write | none | `plugin.install` |
| `mcp:plugin_package_create` | write | none | `plugin.package.create` |
| `mcp:plugin_package_inspect` | read | none | `plugin.package.inspect` |
| `mcp:plugin_package_install` | write | none | `plugin.package.install` |
| `mcp:plugin_package_list` | read | none | `plugin.package.list` |
| `mcp:plugin_package_publish` | share | none | `plugin.package.publish` |
| `mcp:plugin_package_remove` | delete | none | `plugin.package.remove` |
| `mcp:plugin_package_rollback` | delete | none | `plugin.package.rollback` |
| `mcp:plugin_package_search` | read | none | `plugin.package.search` |
| `mcp:plugin_package_test` | read | none | `plugin.package.test` |
| `mcp:plugin_package_update` | write | none | `plugin.package.update` |
| `mcp:plugin_preflight` | read | none | `plugin.preflight` |
| `mcp:plugin_remove` | delete | none | `plugin.remove` |
| `mcp:plugin_run` | read | none | `plugin.run` |
| `mcp:plugin_subjects` | read | none | `plugin.subjects` |
| `mcp:plugin_swap` | write | none | `plugin.swap` |
| `mcp:plugin_tools` | read | none | `plugin.tools` |
| `mcp:prefab_define` | write | none | `prefab.define` |
| `mcp:prefab_instantiate` | write | none | `prefab.instantiate` |
| `mcp:prefab_list` | read | none | `prefab.list` |
| `mcp:profile_compare` | read | none | `profile.compare` |
| `mcp:profile_measure` | write | none | `profile.measure` |
| `mcp:project_create` | write | none | `project.create` |
| `mcp:project_files` | read | none | `project.files` |
| `mcp:project_inspect` | read | none | `project.inspect` |
| `mcp:project_validate` | read | none | `project.validate` |
| `mcp:publish_plan` | send | none | `publish.plan` |
| `mcp:reflection_inspect` | read | none | `reflection.inspect` |
| `mcp:registry_add` | write | none | `registry.add` |
| `mcp:registry_list` | read | none | `registry.list` |
| `mcp:registry_remove` | delete | none | `registry.remove` |
| `mcp:render_capture` | export | none | `render.capture` |
| `mcp:render_close` | delete | none | `render.close` |
| `mcp:render_export` | export | none | `render.export` |
| `mcp:render_sweep` | export | none | `render.sweep` |
| `mcp:revision_diff` | read | none | `revision.diff` |
| `mcp:revision_list` | read | none | `revision.list` |
| `mcp:revision_revert` | write | none | `revision.revert` |
| `mcp:route_list` | read | none | `route.list` |
| `mcp:route_play` | write | none | `route.play` |
| `mcp:rule_explain` | read | none | `rule.explain` |
| `mcp:run_cancel` | write | none | `run.cancel` |
| `mcp:run_events` | read | none | `run.events` |
| `mcp:run_forget` | delete | none | `run.forget` |
| `mcp:run_fork` | write | none | `run.fork` |
| `mcp:run_input` | write | none | `run.input` |
| `mcp:run_inspect` | read | none | `run.inspect` |
| `mcp:run_intervene` | write | none | `run.intervene` |
| `mcp:run_interventions` | read | none | `run.interventions` |
| `mcp:run_measure` | read | none | `run.measure` |
| `mcp:run_profile` | read | none | `run.profile` |
| `mcp:run_query` | read | none | `run.query` |
| `mcp:run_recording` | read | none | `run.recording` |
| `mcp:run_reload` | write | none | `run.reload` |
| `mcp:run_restore` | write | none | `run.restore` |
| `mcp:run_seek` | write | none | `run.seek` |
| `mcp:run_snapshot` | write | none | `run.snapshot` |
| `mcp:run_snapshots` | read | none | `run.snapshots` |
| `mcp:run_start` | write | none | `run.start` |
| `mcp:run_step` | write | none | `run.step` |
| `mcp:run_stop` | write | none | `run.stop` |
| `mcp:run_subscribe` | write | none | `run.subscribe` |
| `mcp:run_until` | write | none | `run.until` |
| `mcp:run_wait` | read | none | `run.wait` |
| `mcp:runtime_apply` | write | none | `runtime.apply` |
| `mcp:runtime_attach` | read | none | `runtime.attach` |
| `mcp:runtime_audio` | read | none | `runtime.audio` |
| `mcp:runtime_audioCapture` | write | none | `runtime.audioCapture` |
| `mcp:runtime_audition` | write | none | `runtime.audition` |
| `mcp:runtime_capture` | read | none | `runtime.capture` |
| `mcp:runtime_close` | delete | none | `runtime.close` |
| `mcp:runtime_detach` | read | none | `runtime.detach` |
| `mcp:runtime_feel` | read | none | `runtime.feel` |
| `mcp:runtime_input` | write | none | `runtime.input` |
| `mcp:runtime_list` | read | none | `runtime.list` |
| `mcp:runtime_open` | write | none | `runtime.open` |
| `mcp:runtime_poll` | read | none | `runtime.poll` |
| `mcp:runtime_preflight` | read | none | `runtime.preflight` |
| `mcp:runtime_query` | read | none | `runtime.query` |
| `mcp:runtime_subscribe` | read | none | `runtime.subscribe` |
| `mcp:runtime_trace` | read | none | `runtime.trace` |
| `mcp:runtime_ui` | read | none | `runtime.ui` |
| `mcp:runtime_window` | read | none | `runtime.window` |
| `mcp:scene_generate` | write | none | `scene.generate` |
| `mcp:scene_patch` | write | none | `scene.patch` |
| `mcp:scene_plan` | read | none | `scene.plan` |
| `mcp:scene_query` | read | none | `scene.query` |
| `mcp:schema_describe` | read | none | `schema.describe` |
| `mcp:schema_list` | read | none | `schema.list` |
| `mcp:script_read` | read | none | `script.read` |
| `mcp:script_run` | admin | none | `script.run` |
| `mcp:script_submit` | admin | none | `script.submit` |
| `mcp:sdk_invoke` | read | none | `sdk.invoke` |
| `mcp:sdk_libraries` | read | none | `sdk.libraries` |
| `mcp:sdk_types` | read | none | `sdk.types` |
| `mcp:search` | read | none | `search` |
| `mcp:sequence_create` | write | none | `sequence.create` |
| `mcp:sequence_patch` | write | none | `sequence.patch` |
| `mcp:sequence_read` | read | none | `sequence.read` |
| `mcp:sequence_sample` | read | none | `sequence.sample` |
| `mcp:sequence_validate` | read | none | `sequence.validate` |
| `mcp:session_attach` | read | none | `session.attach` |
| `mcp:session_close` | delete | none | `session.close` |
| `mcp:session_list` | read | none | `session.list` |
| `mcp:session_open` | write | none | `session.open` |
| `mcp:sky_inspect` | read | none | `sky.inspect` |
| `mcp:state_diff` | read | none | `state.diff` |
| `mcp:terrain_brush` | write | none | `terrain.brush` |
| `mcp:terrain_configure` | write | none | `terrain.configure` |
| `mcp:terrain_path` | write | none | `terrain.path` |
| `mcp:terrain_sample` | read | none | `terrain.sample` |
| `mcp:toolset_list` | read | none | `toolset.list` |
| `mcp:toolset_load` | write | none | `toolset.load` |
| `mcp:toolset_refresh` | write | none | `toolset.refresh` |
| `mcp:toolset_schemas` | read | none | `toolset.schemas` |
| `mcp:toolset_unload` | write | none | `toolset.unload` |
| `mcp:trace_explain` | read | none | `trace.explain` |
| `mcp:tx_commit` | write | none | `tx.commit` |
| `mcp:tx_stage` | write | none | `tx.stage` |
| `mcp:ui_bindings` | read | none | `ui.bindings` |
| `mcp:ui_read` | read | none | `ui.read` |
| `mcp:ui_reload` | write | none | `ui.reload` |
| `mcp:ui_schema` | read | none | `ui.schema` |
| `mcp:ui_set` | write | none | `ui.set` |
| `mcp:ui_test` | read | none | `ui.test` |
| `mcp:ui_transform` | read | none | `ui.transform` |
| `mcp:view_arm` | read | none | `view.arm` |
| `mcp:view_buffer` | read | none | `view.buffer` |
| `mcp:view_capture` | export | none | `view.capture` |
| `mcp:view_compare` | read | none | `view.compare` |
| `mcp:view_diagnose` | export | none | `view.diagnose` |
| `mcp:view_records` | read | none | `view.records` |
| `mcp:view_sheet` | export | none | `view.sheet` |
| `mcp:view_visibility` | write | none | `view.visibility` |
| `mcp:water_clear` | delete | none | `water.clear` |
| `mcp:water_configure` | write | none | `water.configure` |
| `mcp:water_inspect` | read | none | `water.inspect` |
| `mcp:water_query` | read | none | `water.query` |
| `mcp:water_sample` | read | none | `water.sample` |
| `mcp:workspace_import` | write | none | `workspace.import` |
| `mcp:workspace_status` | read | none | `workspace.status` |
| `mcp:workspace_sync` | write | none | `workspace.sync` |

### Sources

| Source | Kind | Reads or output | Method | Category | Private | Operations | Cost |
|---|---|---|---|---|---|---|---|

### Actions

None.

### Bus events

None.
<!-- /generated:capabilities -->

### Errors

<!-- generated:errors -->
| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_INVALID` | the cursor is malformed, or belongs to another source, account or scope |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `RATE_LIMITED` | the provider asked the plugin to slow down |
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
| `SERVER_NOT_REGISTERED` | the psychoengine MCP server could not be registered; restart OpenCode, shown in status |
| `BINARY_MISSING` | the pinned pe binary is not installed; run /psychoengine-install or set path, shown in status |
| `BINARY_UNVERIFIED` | the pe binary or a pinned runtime file does not match its pinned SHA-256 or mode, shown in status |
| `UNSUPPORTED_PLATFORM` | this platform has no pinned PsychoEngine release; set path to your own pe binary, shown in status |
| `STATUS_UNAVAILABLE` | the PsychoEngine diagnostic report could not be read; restart OpenCode, shown in status |
| `DOCTOR_FAILED` | pe doctor or pe browser status did not answer; run /psychoengine-doctor, shown in status |
| `BROWSER_UNAVAILABLE` | pe browser install or the WebGPU probe did not answer; run /psychoengine-doctor, shown in status |
| `INSTALL_FAILED` | downloading or unpacking the pinned PsychoEngine runtime failed, shown in status |
<!-- /generated:errors -->
