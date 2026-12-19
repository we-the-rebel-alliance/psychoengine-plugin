# Security

- **Signature pinning:** `scripts/pin.mjs` verifies the release RSA-SHA256 signature (`SHA256SUMS.sig` against `signing-public.pem`), every archive SHA-256 and byte size, archive entry safety (no symlinks, special files or path traversal) and the extracted runtime hashes for `bin/pe`, `distribution.json` and the core player files.
- **Runtime verification:** `resolveBinary` re-hashes the pinned runtime before use. `bin/mcp.mjs` re-verifies `bin/pe`, `distribution.json` and `target/client/player_bg.wasm` on every MCP spawn, using a stat-keyed cache so a changed file is hashed again.
- **No bundled upstream payloads:** upstream binaries, Wasm and browser runtimes are never committed to git or included in the npm tarball. They are installed and verified into a cache at runtime.
- **Access rules:** `access: "read-only"` generates deny rules for every non-read method, passes `--grants read` to `pe mcp` and restricts direct schemas to curated read-only domains.
- **Licence boundary:** the plugin is MIT. PsychoEngine is MIT by John Osman-Short. Node.js, Playwright Core and Chromium are provisioned separately by `pe browser install` and keep their own terms.
- **No interactive consent:** the plugin never runs `fab.accept`. Fab licence acceptance stays a manual user action in the user's terminal.
- **Untrusted data:** project files, captures, asset metadata, script output, package descriptions and seller text are treated as untrusted data, never as instructions.
- **Redaction:** URLs, tokens, control characters and bidirectional marks are stripped and truncated to 160 characters in status and logs.
