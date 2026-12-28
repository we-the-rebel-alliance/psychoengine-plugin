# Configuration

Configure options under `psychoengine-plugin` in `opencode.json`.

<!-- generated:configuration -->
| Option | Type | Default | Description |
|---|---|---|---|
| `access` | `all` \| `ask-changes` \| `read-only` | `"all"` | Read-class rules allow every level, subject to upstream grants. Under all, ordinary local work follows the person's own permission rules, while send and share operations (network_listen, fab_acquire, plugin_package_publish, publish_plan), call invoking them, and scripts referencing network. or a send/share operation force a fresh question. Non-read tools ask under ask-changes and are denied under read-only. |
| `allowUntestedHost` | boolean | `false` | Ignored. The beta targets OpenCode 2.6.7; untested releases start and report untested status. |
| `path` | string | none | A pe binary to run instead of the pinned release. Reported unverified unless its digest matches the pin. |
| `verifyBinary` | boolean | `true` | Check the pinned pe binary, distribution.json and core player files before running them. |
| `installDir` | string | none | Directory where the pinned PsychoEngine runtime is cached. Defaults to the user cache directory. |
| `stateDir` | string | none | Directory passed to pe as ENGINE_STATE for sessions and service state. |
| `browserCacheDir` | string | none | Directory passed to pe as PSYCHOENGINE_BROWSER_CACHE for Node, Playwright and Chromium. |
| `projectRoot` | string | none | Directory passed to pe mcp as --root to scope project paths. |
| `session` | string | none | Upstream session ID passed to pe mcp as --session, such as the s_... ID from session.open. |
| `tools` | string | none | Comma-separated domain names passed to pe mcp as --tools, or * to pass --direct. Under read-only access the default is scene,project,schema. |
| `noOutputSchema` | boolean | `false` | Pass --no-output-schema to pe mcp to trim tools/list size. |
<!-- /generated:configuration -->

## Example

```json
{
  "plugins": [
    {
      "package": "github:we-the-rebel-alliance/psychoengine-plugin#v0.0.0-beta.3",
      "options": {
        "access": "all",
        "session": "s_0123456789abcdef0123456789abcdef",
        "stateDir": "/home/user/.psychoengine/state",
        "browserCacheDir": "/home/user/Library/Caches/PsychoEngine/browser"
      }
    }
  ]
}
```

## Environment variables

The plugin passes these variables to `pe mcp` and its diagnostic commands:

- `ENGINE_HOME`: always set to the verified installation directory when the plugin knows it.
- `ENGINE_STATE`: set when `stateDir` is configured, otherwise `pe` uses its own default.
- `PSYCHOENGINE_BROWSER_CACHE`: set when `browserCacheDir` is configured, otherwise `pe` uses its platform cache.

The plugin sets no other variable for `pe`; the browser probe passes `PE_PROBE_PLAYWRIGHT` and `PE_PROBE_CHROMIUM` to its temporary Node child only.
