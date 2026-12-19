# Access levels

The plugin generates one rule per declared method from the `access` option. Reads run at every level, other classes ask under `ask-changes` and are off under `read-only`.

| Method class | `all` | `ask-changes` | `read-only` | Examples |
| --- | --- | --- | --- | --- |
| `read` | allow | allow | allow | `status`, `report`, `psychoengine_guide`, `psychoengine_scene_query`, `psychoengine_project_inspect` |
| `write` | allow | ask | deny | `psychoengine_session_open`, `psychoengine_scene_patch`, `psychoengine_toolset_load` |
| `export` | allow | ask | deny | `psychoengine_render_capture`, `psychoengine_view_diagnose`, `psychoengine_plugin_package_publish` |
| `delete` | allow | ask | deny | `psychoengine_session_close`, `psychoengine_plugin_remove`, `psychoengine_render_close` |
| `admin` | allow | ask | deny | `psychoengine_call`, `psychoengine_script_run`, `psychoengine_script_submit`, `psychoengine_native_run` |

## The dispatcher and scripts

`mcp:call` is `admin` because it reaches every one of the 317 registry operations, including writes, exports and `script.run`. `mcp:script_run` is `admin` because Psychoscript executes code with the session's grants. Neither method is ever class `read`.

## Read-only mode

Under `read-only` the plugin:

- passes `--grants read` to `pe mcp` as defence in depth, so upstream refuses operations that need `stage`, `commit`, `execute`, `acquire` or `native` even if a rule is bypassed;
- passes `--tools scene,project,schema` unless the `tools` option sets another domain list, so a read-only agent can call `psychoengine_scene_query`, `psychoengine_project_inspect`, `psychoengine_project_validate`, `psychoengine_schema_list` and the other direct tools in those domains;
- denies `psychoengine_call`, `psychoengine_script_run` and `psychoengine_session_open` by rule.

Direct tools outside the fixed set require `options.session` set to the upstream `s_...` session ID, because `pe mcp` binds direct schemas to one active session. Open a session with the CLI first, for example `pe session.open --project /work/game --key open-1`, then put the returned ID in `options.session`.

The curated list stays small: `scene,project,schema` adds ten direct tools to the default eight, about 4,200 tokens with output schemas or about 3,200 with `noOutputSchema: true` in PsychoEngine `0.2.2`. Add `revision`, `artifact` or `ui` through the `tools` option when a task needs them. `scene_plan` and `scene_patch` are listed by the `scene` domain but need a stage grant, so upstream refuses them with `capability_denied` under `--grants read`.

## Name prefix rule

`publish.plan` only lists release files and never uploads or publishes, but the contract's method-name prefix rule requires a `publish_*` method to be class `send`. The plugin raises its class to `send`, so the dry run asks under `ask-changes` and is denied under `read-only`. This is the only operation whose class the prefix rule raises.

## Dynamic tools

`toolset.load`, `--tools`, `--direct` and pinned package authoring tools can add tools after startup. Set the `tools` option to `*` to pass `--direct` and expose direct schemas for all 317 operations. Every registry operation has its own `mcp:<tool>` row, so direct tools keep their true class. Dynamic package tools not named in the manifest fall under `mcp:*`, which is `admin`: allowed under `all`, asked under `ask-changes` and denied under `read-only`.
