# Quick start

1. Start OpenCode with `psychoengine-plugin` enabled.
2. Run `/psychoengine-status` or `/psychoengine-doctor` to confirm the pinned binary, `pe doctor` inventory, player, skill, browser components and WebGPU availability.
3. Ask the agent to create or open a project. The default `pe mcp` server exposes `psychoengine_guide`, `psychoengine_search`, `psychoengine_describe`, `psychoengine_session_open`, `psychoengine_session_list`, `psychoengine_session_attach`, `psychoengine_script_run` and the generic `psychoengine_call` dispatcher.
4. Create a project with `project.create`, open a session with `session.open`, attach with `psychoengine_session_attach`, then call dotted operations through `psychoengine_call`. Load domains with `toolset.load` when direct tools help.
5. For read-only use, open the session first with the CLI, set `options.session` to the returned `s_...` ID, and the plugin exposes curated direct domains (`scene,project,schema`) with `--grants read`.
6. Never run `fab.accept` on the user's behalf; the user records Fab decisions in their own terminal. `fab.acquire` is class `share` because Fab credit pricing, spend bounds and licence authority are unverified, so it follows the `access` level and OpenCode rules. Use read-class checks such as `fab.inspect`; `fab.credits` is a read-only lookup with no claimed charge or credit price.
