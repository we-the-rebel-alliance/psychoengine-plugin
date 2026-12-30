# Access levels

The plugin generates one rule per declared method from the `access` option. Rules in the `read` class allow at every level, but upstream grants still apply: a read-class operation that requires a non-read grant is refused by `pe mcp` when it runs with `--grants read` (see Read-only mode). Permissions are allowed by default under `all`: every non-denied method runs under the person's own OpenCode rules. Under `ask-changes` every mutating method asks first, and under `read-only` every mutating method is denied. A declared `effect: "deny"` and user OpenCode `ask` and `deny` rules always apply. `call` derives the class of the called operation from the manifest, so read operations through `psychoengine_call` do not ask at `ask-changes` while writes, deletes, scripts and unknown operations keep their mutating class.

| Method class | `all` | `ask-changes` | `read-only` | Examples |
| --- | --- | --- | --- | --- |
| `read` | allow | allow | allow | `status`, `report`, `psychoengine_guide`, `psychoengine_scene_query`, `psychoengine_project_inspect`, `psychoengine_project_validate` |
| `write` | allow | ask | deny | `psychoengine_session_open`, `psychoengine_scene_patch`, `psychoengine_toolset_load` |
| `export` | allow | ask | deny | `psychoengine_render_capture`, `psychoengine_view_diagnose`, `psychoengine_render_export` |
| `delete` | allow | ask | deny | `psychoengine_session_close`, `psychoengine_plugin_remove`, `psychoengine_render_close` |
| `send` | allow | ask | deny | `psychoengine_publish_plan` |
| `share` | allow | ask | deny | `psychoengine_network_listen`, `psychoengine_plugin_package_publish`, `psychoengine_fab_acquire` |
| `admin` | allow | ask | deny | `psychoengine_call`, `psychoengine_script_run`, `psychoengine_script_submit`, `psychoengine_native_run` |

## The dispatcher and scripts

`mcp:call` is `admin` because it reaches all 317 registry operations, including writes, exports, `script.run` and `fab.acquire`. `mcp:script_run` is `admin` because Psychoscript executes code with the session's grants. Neither method is ever class `read`. Under `ask-changes` a `call` of a known read operation follows the read rule and does not ask; unknown operations, writes, deletes and scripts keep their stricter mutating class and ask. A declined ask has no effect and is not retried automatically.

## Unclassified tools

No `mcp:*` wildcard row is declared. The reviewed concrete expansion is pinned row by row: 317 registry operations plus `call`, with `status` and `report` as register methods; `mcp:fab_acquire` is `share`. A direct tool, loaded toolset, pinned package authoring tool or other listed entry outside that expansion is reported as unknown; it runs under `all` subject to the person's OpenCode rules, asks for confirmation under `ask-changes`, and is refused under `read-only` until a reviewed release classifies it.

## Fab operations

`mcp:fab_acquire` is class `share` through both the direct tool and `mcp:call`, so it runs under `all` subject to the person's rules, asks under `ask-changes` and is denied under `read-only`. The repository has no Fab price, credit value, quota, spend bound, usage measurement or licence authority to enforce, so the plugin does not add a Fab source or action and does not claim a price. `mcp:fab_credits` stays `read` with no effect narrowing: it is a read-only credit lookup, requires no confirmation under read rules, claims no charge or credit price and does not acquire assets or accept licences. Read-class Fab tools such as `fab.inspect` and `fab.search` stay available under read rules, and `mcp:fab_import` stays `write`. `fab.files` is read class but needs the upstream `acquire` grant, so `--grants read` refuses it upstream.

## Read-only mode

Under `read-only` the plugin:

- passes `--grants read` to `pe mcp` as defence in depth, so upstream refuses operations that need `stage`, `commit`, `execute`, `acquire` or `native` even if a rule is bypassed;
- passes `--tools scene,project,schema` unless the `tools` option sets another domain list, so a read-only agent can call `psychoengine_scene_query`, `psychoengine_project_inspect`, `psychoengine_project_validate`, `psychoengine_schema_list` and the other direct tools in those domains;
- denies `psychoengine_call`, `psychoengine_script_run` and `psychoengine_session_open` by rule.

Direct tools outside the fixed set require `options.session` set to the upstream `s_...` session ID, because `pe mcp` binds direct schemas to one active session. Open a session with the CLI first, for example `pe session.open --project /work/game --key open-1`, then put the returned ID in `options.session`.

The curated list stays small: `scene,project,schema` adds ten direct tools to the default eight, about 4,200 tokens with output schemas or about 3,200 with `noOutputSchema: true` in PsychoEngine `0.2.2`. Add `revision`, `artifact` or `ui` through the `tools` option when a task needs them. `scene_plan` and `scene_patch` are listed by the `scene` domain but need a stage grant, so upstream refuses them with `capability_denied` under `--grants read`. `scene_plan` stays in the `read` class because it previews without changing state, so the plugin rule allows it; upstream enforcement still refuses it under `read-only`.

## Name prefix rule

`publish.plan` only lists release files and never uploads or publishes, but the contract's method-name prefix rule requires a `publish_*` method to be class `send`. The plugin raises its class to `send`, so the dry run asks under `ask-changes` and is denied under `read-only`. This is the only operation whose class the prefix rule raises.

## Dynamic tools

`toolset.load`, `--tools`, `--direct` and pinned package authoring tools can add tools after startup. Set the `tools` option to `*` to pass `--direct` and expose direct schemas for all 317 operations. Every registry operation has its own `mcp:<tool>` row, so direct tools keep their true class and operation. Unknown or dynamic package tools not named in the manifest are treated as unclassified: they run under `all` subject to user rules, ask for confirmation under `ask-changes` and are refused under `read-only` until a reviewed release adds a concrete row. `/psychoengine-status` and `report` count them as unknown.
