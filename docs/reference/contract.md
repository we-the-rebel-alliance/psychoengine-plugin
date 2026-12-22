# Contract

## For

Driving PsychoEngine WebGPU game projects from OpenCode through `pe mcp`: scenes, Psychoscript authoring, previews, film direction, diagnostics, browser authoring and background jobs.

## Not for

Blender .blend DCC, Cycles rendering, or offline physics/fluid bakes: use baku.

## Publishes

On each `v*` tag on `master`, a GitHub Release containing the packed npm tarball `we-the-rebel-alliance-psychoengine-plugin-<version>.tgz`, `conformance.json`, and `SHA256SUMS`.

## Consumes

`@we-the-rebel-alliance/plugin-contract` `v0.0.0-beta`, `@opencode/plugin` `2.6.4`, and upstream `JackShort/PsychoEngine` `0.2.2` (`MIT`, pinned by signature, archive SHA-256 and runtime SHA-256 in `manifest/psychoengine.json`).

## Run by

OpenCode `>=2.5.1 <2.7.0` (tested on `2.6.4`), installed from a GitHub Release tag.
