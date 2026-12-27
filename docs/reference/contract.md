# Contract

## For

Driving PsychoEngine WebGPU game projects from OpenCode through `pe mcp`: scenes, Psychoscript authoring, previews, film direction, diagnostics, browser authoring and background jobs.

## Not for

Blender .blend DCC, Cycles rendering, or offline physics/fluid bakes: use baku.

## Publishes

On each `v<version>` tag, a GitHub Release containing the packed npm tarball `we-the-rebel-alliance-psychoengine-plugin-<version>.tgz`, `conformance.json`, and `SHA256SUMS`. `v0.0.0-beta.2` is a beta release for OpenCode 2.6.7.

## Consumes

`@we-the-rebel-alliance/plugin-contract` `v0.0.0-beta.3`, `@opencode/plugin` `2.6.7`, and upstream `JackShort/PsychoEngine` `0.2.2` (`MIT`, pinned by signature, archive SHA-256 and runtime SHA-256 in `manifest/psychoengine.json`).

## Run by

OpenCode `2.6.7`, installed from a GitHub Release tag. Another version starts, and `status` reports it as untested.
