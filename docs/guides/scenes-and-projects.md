# Scenes and projects

PsychoEngine has no shared default scene. Create or open a project, open a session and pass its `s_...` ID on every project call.

- Create a project with `project.create` in an empty directory and a unique `requestKey`. Templates include `blank`, `duel` and `four-banners`.
- Open a session with `session.open` and reuse it with `psychoengine_session_attach` or `session.list`.
- Query the scene with `scene.query`. Read component fields with `schema.describe` or `schema.list`, and inspect the project with `project.inspect` and `project.validate`.
- Stage uncertain edits with `scene.plan` and `tx.stage`, then commit with `scene.patch` or `tx.commit`. Each committed edit advances the revision.
- Write Psychoscript in a `.psy` file and run it with `psychoengine_script_run`. A program starts with `const {scene, render} = studio()` and returns JSON.
- Load domains on demand with `toolset.list` and `toolset.load`. Loading a tool never grants access. Direct tool names replace dots with underscores.
- On a conflict reattach, inspect the head revision and reapply intentionally with a new key. Reuse a request key only for an identical retry.

For gameplay, read `psychoengine_guide` with `gameplay` and inspect `sdk.types`. Gameplay is a separate fixed-step module; read the `gameplay` guide for installation. For lighting, geometry, water, models and packages, read the matching guide topic before building a scene.
