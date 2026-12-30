# Slash commands and TUI

- `/psychoengine-status`: prints the full status report and any missing agent permission rules.
- `/psychoengine-doctor`: runs `pe doctor`, `pe browser status` and the WebGPU probe, and reports inventory verification, player readiness, skill readiness, Node, Playwright, Chromium and WebGPU availability.
- `/psychoengine-install`: downloads and SHA-256 verifies the pinned PsychoEngine `0.2.2` runtime into the local cache.
- `/psychoengine-browser-install`: runs `pe browser install` for the configured browser cache and reports Node, Playwright Core and Chromium status.
- `/psychoengine` (TUI): opens an interactive status dialogue (`r` to refresh, `Esc` to close).

The plugin never runs `fab.accept`. Fab decisions are interactive and belong to the user's own terminal. `fab.acquire` is class `share` through both the direct tool and `psychoengine_call`, so it follows the `access` level and OpenCode rules; the plugin does not accept licences or claim a Fab price.
