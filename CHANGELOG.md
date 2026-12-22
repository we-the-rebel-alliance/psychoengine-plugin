# Changelog

## Pending changes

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
