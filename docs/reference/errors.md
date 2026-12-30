# Errors

Every error follows `CODE: What happened. Next step: What to do.`

## Codes

The errors table matches the generated table in `README.md`.

| Code | Meaning |
|---|---|
| `NEEDS_SIGN_IN` | the account is not signed in |
| `SCOPE_MISSING` | the call needs a scope the person has not confirmed |
| `ACCOUNT_REQUIRED` | the plugin serves several accounts and the call names none |
| `ACCOUNT_UNKNOWN` | the call names an alias the plugin does not serve |
| `ACCOUNT_MISMATCH` | the item belongs to another account |
| `CURSOR_INVALID` | the cursor is malformed, or belongs to another source, account or scope |
| `CURSOR_EXPIRED` | the provider no longer keeps the history the cursor names |
| `RATE_LIMITED` | the provider asked the plugin to slow down |
| `BUDGET_EXCEEDED` | the read would cost more than the person allows |
| `SOURCE_DISABLED` | the person turned this source or action off |
| `TOO_LARGE` | the answer is larger than the source's maxBytes |
| `INPUT_INVALID` | the input does not match the method's schema |
| `SOURCE_UNKNOWN` | the plugin declares no such source |
| `NOT_FOUND` | the requested item does not exist |
| `SCHEMA_VIOLATION` | an answer does not keep the contract's shape |
| `PERMISSION_DENIED` | the person's grant does not cover the call, or the person declined the change |
| `PLAN_INVALID` | the plan is missing, or belongs to another method |
| `PLAN_USED` | the plan is already in flight or failed after starting |
| `GRANT_INVALID` | the action grant did not verify, or was already spent |
| `HOST_UNTESTED` | OpenCode is outside the plugin's tested range |
| `OPTIONS_INVALID` | the plugin's options do not match their schema |
| `UNAVAILABLE` | the provider could not be reached |
| `SERVER_NOT_REGISTERED` | the psychoengine MCP server could not be registered; restart OpenCode, shown in status |
| `BINARY_MISSING` | the pinned pe binary is not installed; run /psychoengine-install or set path, shown in status |
| `BINARY_UNVERIFIED` | the pe binary or a pinned runtime file does not match its pinned SHA-256 or mode, shown in status |
| `UNSUPPORTED_PLATFORM` | this platform has no pinned PsychoEngine release; set path to your own pe binary, shown in status |
| `STATUS_UNAVAILABLE` | the PsychoEngine diagnostic report could not be read; restart OpenCode, shown in status |
| `DOCTOR_FAILED` | pe doctor or pe browser status did not answer; run /psychoengine-doctor, shown in status |
| `BROWSER_UNAVAILABLE` | pe browser install or the WebGPU probe did not answer; run /psychoengine-doctor, shown in status |
| `INSTALL_FAILED` | downloading or unpacking the pinned PsychoEngine runtime failed, shown in status |

## Plugin status codes

- `SERVER_NOT_REGISTERED`: the `psychoengine` MCP server could not be registered.
- `BINARY_MISSING`: the pinned `pe` binary is missing; run `/psychoengine-install` or set `path`.
- `BINARY_UNVERIFIED`: `pe`, `distribution.json` or a pinned runtime file failed SHA-256 or file-mode checks.
- `UNSUPPORTED_PLATFORM`: no pinned PsychoEngine build exists for this OS and architecture; set `path`.
- `STATUS_UNAVAILABLE`: the status report could not be read.
- `DOCTOR_FAILED`: `pe doctor` or `pe browser status` did not answer.
- `BROWSER_UNAVAILABLE`: `pe browser install` or the WebGPU probe did not answer.
- `INSTALL_FAILED`: downloading or unpacking the pinned PsychoEngine archive failed.
