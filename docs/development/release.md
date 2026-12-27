# Release

An annotated tag `v<version>` on a green commit of `master` (for example with `npx plugin-kit release <version>`) starts `.github/workflows/release.yml`, which calls `reusable-plugin-release.yml` and produces the npm tarball, `conformance.json`, and `SHA256SUMS` as GitHub Release assets. `v0.0.0-beta.2` is a beta release for OpenCode 2.6.7.

Default CI runs offline synthetic tests only and skips live proof when no verified pinned installation exists. A release qualification requires the explicit mandatory live proof run (`PSYCHOENGINE_REQUIRE_LIVE_PROOF=1`) against a verified pinned `pe` `0.2.2` installation, including its warm-cache tamper proof, and the stock host gate. When the real engine is unavailable, `capabilities.plugin.host.tested` remains empty.
