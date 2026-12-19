# Automations

`psychoengine-plugin` is a tools-only plugin with no `events` or `snapshot` sources (`sources: []`) and no actions (`actions: []`). Use OpenCode automations with `tools.psychoengine.status` or `tools.psychoengine.report` only when a user schedules a recurring check explicitly. Jobs such as film renders belong to a PsychoEngine session and are started through `psychoengine_call`, not through an automation source.
