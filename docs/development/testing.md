# Testing

- **Unit suite (`npm test`):** Vitest tests under `test/unit/`.
- **Pack suite (`npm run test:pack`):** Bun tests packing the tarball, verifying contents, executable permissions on `bin/mcp.mjs`, zero runtime deps, no upstream payloads and self-contained bundles.
- **Host suite (`npm run test:host`):** Bun tests running inside a real OpenCode `2.6.4` host against a fake `pe` binary (`test/fixtures/fake-pe.mjs`), checking the declared tools, access rules, dynamic toolset loading, package tools, skills and commands, plus live `pe` `0.2.2` parity when a local binary exists.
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
| `test/unit/manifest.test.ts` | Vitest | contract manifest validation and method classification |
| `test/unit/native.test.ts` | Vitest | pin parsing, archive entry safety and target directory verification |
| `test/unit/notice.test.ts` | Vitest | NOTICE verbatim licences and upstream attributions |
| `test/unit/options.test.ts` | Vitest | plugin option validation and defaults |
| `test/unit/repository-style.test.ts` | Vitest | README sections, package privacy and export usage |
| `test/unit/server.test.ts` | Vitest | MCP command flags, environment, server registration and spawn verification |
| `test/unit/skills.test.ts` | Vitest | skill parsing, budgets and registration |
| `test/unit/style.test.ts` | Vitest | British English, contractions and dash house style |
| `test/unit/tui.test.ts` | Vitest | TUI view formatting and keymap commands |
| `test/pack/pack.test.ts` | Bun | tarball contents, no upstream payloads and self-contained bundles |
| `test/host/psychoengine.test.ts` | Bun | OpenCode 2.6.4 host, access enforcement, dynamic tools and conflicts |
| `test/host/live.test.ts` | Bun | live `pe` `0.2.2` MCP parity, toolset notifications and read-only grants |
| `test/host/skills.test.ts` | Bun | shipped skill registration in OpenCode 2.6.4 |
