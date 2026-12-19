# Architecture

- **Entry (`src/index.ts`):** checks `assertHost`, validates `skills/psychoengine/SKILL.md`, parses `options`, resolves and verifies `pe` (`src/provider/`), registers `mcp.servers.psychoengine` through `bin/mcp.mjs`, registers `status` and `report` through `plugin-contract/register`, and adds four slash commands.
- **Provider (`src/provider/`):** resolves `pe` from the option path, `PSYCHOENGINE_BIN`, the pinned cache or an existing verified install; verifies signature, archive and runtime hashes against `manifest/psychoengine.json`; installs missing runtimes on demand under `access: "all"` or `/psychoengine-install`; probes `pe version`, `pe doctor`, `pe browser status` and WebGPU.
- **MCP wiring (`bin/mcp.mjs`):** re-verifies `bin/pe`, `distribution.json` and `player_bg.wasm` at every spawn, then runs `pe mcp` with `--session`, `--tools`, `--no-output-schema`, `--grants read` (read-only) and `--root` as configured.
- **Report (`src/report.ts`, `src/report-build.ts`):** defines the diagnostic report model, schema, formatting and RPC definition used by `report`, the TUI and slash commands.
- **TUI (`src/tui.ts`):** minimal SolidJS dialogue reading `ReportRpc` (`psychoengine.report`) over RPC.
- **Packaging (`scripts/build.mjs`):** bundles `src/index.ts` and `src/tui.ts` into self-contained `dist/index.js` and `dist/tui.js` with zero runtime npm dependencies.
