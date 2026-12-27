# Installation

`v0.0.0-beta.1` is a beta release for OpenCode 2.6.7.

Install the plugin from GitHub:

```sh
opencode plugin add github:we-the-rebel-alliance/psychoengine-plugin#v0.0.0-beta.1
```

PsychoEngine is local and account-free. Installation needs no provider sign-in, credentials or account connection. Node is not needed: the plugin uses Node on `PATH` when available, and otherwise starts its MCP wrapper with OpenCode's own runtime.

## Supported platforms

PsychoEngine `0.2.2` ships signed releases for four targets, all pinned in `manifest/psychoengine.json`:

- **macOS on Apple silicon** (`darwin-arm64`): archive `psychoengine-0.2.2-macos-arm64.tar.gz`.
- **macOS on Intel** (`darwin-x64`): archive `psychoengine-0.2.2-macos-x64.tar.gz`.
- **Linux x86_64** (`linux-x64-gnu`): archive `psychoengine-0.2.2-linux-x64.tar.gz`.
- **Windows x64** (`win32-x64`): archive `psychoengine-0.2.2-windows-x64.zip`.

Browser authoring needs Node, Playwright Core and Chromium with WebGPU. Run `/psychoengine-browser-install` or `pe browser install` to provision them into the browser cache.

## Installing PsychoEngine

- Under `access: "all"` (default), the plugin reuses an existing matching install under `~/.local/share/psychoengine/versions/0.2.2`, or downloads and verifies the pinned `0.2.2` release on first setup.
- Under `access: "ask-changes"` or `"read-only"`, run `/psychoengine-install` to download and verify PsychoEngine explicitly.
- To supply your own `pe` binary, set `options.path` in `opencode.json`.
- Browser components are never downloaded by the plugin setup. Use `/psychoengine-browser-install` or `pe browser install`.

The plugin does not commit or ship upstream binaries, Wasm payloads or browser runtimes. Everything is downloaded to a cache and verified by SHA-256.
