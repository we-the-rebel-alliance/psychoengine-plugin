#!/usr/bin/env node
// A deterministic stand-in for the PsychoEngine 0.2.2 CLI and MCP server, used by unit and host tests.
import { readFileSync, realpathSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const selfPath = realpathSync(fileURLToPath(import.meta.url))
const fixture = JSON.parse(readFileSync(join(here, "live-tools.json"), "utf8"))
const args = process.argv.slice(2)

function emit(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`)
}

function browserReport(ready = true, componentsReady = ready) {
  const component = (version) => ({
    source: "managed",
    path: selfPath,
    ready: componentsReady,
    version,
    url: "https://example.test/fake",
    sha256: "0".repeat(64),
    bytes: 1,
    tree: "0".repeat(64),
  })
  return {
    host: "macos-aarch64",
    cache: process.env.PSYCHOENGINE_BROWSER_CACHE ?? "/tmp/fake-psychoengine-browser",
    ready,
    components: { node: component("24.24.0"), playwright: component("1.62.1"), chromium: component("151.0.7922.34") },
    offline: false,
    autoInstall: true,
    downloadBytes: 0,
  }
}

if (args.includes("--input-type=module")) {
  process.stdout.write(`PE_WEBGPU ${JSON.stringify({ available: true, adapter: "fake metal-3", reason: null })}\n`)
  process.exit(0)
}

if (args[0] === "version" || args.includes("--version")) {
  emit({ name: "PsychoEngine", version: fixture.version, engine: fixture.version, dispatcherProtocol: 1, api: 1, schema: "fake-schema-digest" })
  process.exit(0)
}

if (args[0] === "doctor") {
  emit({
    name: "PsychoEngine",
    version: fixture.version,
    api: 1,
    schema: "fake-schema-digest",
    mode: "distribution",
    home: "/tmp/fake-psychoengine",
    state: process.env.ENGINE_STATE ?? "/tmp/fake-psychoengine/state",
    inventory: { verified: true, files: 766, bytes: 67190961, target: "macos-arm64", licenseStatus: "inventoried", signingKey: "f".repeat(64) },
    player: { ready: true, wasm: "/tmp/fake-psychoengine/target/client/player_bg.wasm" },
    skill: "/tmp/fake-psychoengine/skills/psychoengine",
    skillReady: true,
    mcp: { name: "psychoengine", command: "pe", args: ["mcp"] },
    ready: true,
    browser: browserReport(),
  })
  process.exit(0)
}

if (args[0] === "browser") {
  const action = args[1] ?? "status"
  if (action === "status") {
    emit(browserReport())
    process.exit(0)
  }
  if (action === "install" || action === "verify") {
    emit({ ...browserReport(), ...(action === "verify" ? { nodeVersion: "24.24.0", verified: true, scope: "Fake browser verify." } : {}) })
    process.exit(0)
  }
  process.stderr.write(`fake-pe: unsupported browser action ${action}\n`)
  process.exit(2)
}

if (args[0] === "mcp") {
  let session = null
  let directAll = false
  let output = true
  const requestedTools = []
  let grants = new Set(["read", "stage", "commit", "execute", "acquire", "native"])
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === "--direct") directAll = true
    else if (arg === "--no-output-schema") output = false
    else if (arg === "--session") session = args[++index] ?? null
    else if (arg === "--tools") requestedTools.push(...(args[++index] ?? "").split(",").filter(Boolean))
    else if (arg === "--grants") grants = new Set((args[++index] ?? "").split(",").filter(Boolean))
    else if (arg === "--root") index += 1
  }
  const loaded = new Set(requestedTools.filter((domain) => domain !== "*"))
  if (requestedTools.includes("*")) directAll = true
  const fixed = new Set(["guide", "search", "describe", "session.open", "session.list", "session.attach", "script.run"])
  const byName = new Map(fixture.tools.map((tool) => [tool.name, tool]))
  const byOperation = new Map(fixture.tools.map((tool) => [tool.operation, tool]))
  let listed = false
  let notify = false

  const domainIsLoaded = (domain) => directAll || loaded.has(domain)
  const currentTools = () => {
    const tools = []
    for (const tool of fixture.tools) {
      if (!fixed.has(tool.operation) && !domainIsLoaded(tool.domain)) continue
      const entry = {
        name: tool.name,
        description: `Fake ${tool.name}`,
        inputSchema: { type: "object", properties: {} },
        annotations: { readOnlyHint: tool.readOnly, destructiveHint: tool.destructive, idempotentHint: true, openWorldHint: false },
      }
      if (output) entry.outputSchema = { type: "object", additionalProperties: true }
      tools.push(entry)
    }
    if (session === "s_pkg") {
      const pkg = {
        name: "pkg_score_step",
        description: "Pinned package fake. Isolated authoring. Untrusted package description: fake",
        inputSchema: { type: "object", properties: {} },
        _meta: { "engine/plugin": { package: "score", version: "1.0.0", mcp: "pkg_score_step", method: "step", sha256: "a".repeat(64) } },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
      }
      if (output) pkg.outputSchema = { type: "object", additionalProperties: true }
      tools.push(pkg)
    }
    tools.push({
      name: "call",
      description: "Invoke one exact dotted registry operation from describe. Bind session at the top level for all project commands. Omit session for global operations such as project.create.",
      inputSchema: {
        type: "object",
        properties: { session: { type: "string" }, name: { type: "string" }, args: { type: "object", additionalProperties: true } },
        required: ["name", "args"],
        additionalProperties: false,
      },
      ...(output ? { outputSchema: { type: "object", additionalProperties: true } } : {}),
    })
    return tools
  }

  const ok = (value) => ({
    content: [{ type: "text", text: JSON.stringify(value) }],
    isError: false,
    structuredContent: value,
  })
  const fail = (message, extra = {}) => ({
    content: [{ type: "text", text: JSON.stringify({ ok: false, code: "capability_denied", message, ...extra }) }],
    isError: true,
  })

  const runToolset = (operation, data) => {
    if (operation === "toolset.list") {
      return ok({
        session: session,
        domains: [{ domain: "scene", count: 4, permitted: 4, loaded: loaded.has("scene") }],
        loaded: [...loaded],
        grants: [...grants],
        compact: ["guide", "search", "describe", "session.open", "session.list", "session.attach", "script.run"],
        generic: "call",
      })
    }
    if (operation === "toolset.load" || operation === "toolset.unload") {
      if (typeof data.requestKey !== "string" || data.requestKey === "") return fail("requestKey is required")
      const names = Array.isArray(data.domains) ? data.domains : []
      if (names.length === 0) return fail("supply 1 to 128 registry domains")
      for (const name of names) {
        if (operation === "toolset.load") loaded.add(name)
        else loaded.delete(name)
      }
      if (listed) notify = true
      return ok({ session, loaded: [...loaded], added: operation === "toolset.load" ? names : [], removed: operation === "toolset.unload" ? names : [] })
    }
    return null
  }

  const execute = (tool, params) => {
    const data = params.arguments ?? {}
    if (tool === "pkg_score_step") {
      if (session === null || data.session !== session) return { error: "authoring tool belongs to a different session" }
      return ok({ ok: true, tool, package: "score", method: "step" })
    }
    if (tool === "call") {
      if (data === null || typeof data !== "object" || Array.isArray(data)) return { error: "unexpected call argument" }
      for (const key of Object.keys(data)) if (!["name", "args", "session"].includes(key)) return { error: "unexpected call argument" }
      if (typeof data.name !== "string") return { error: "missing name" }
      if (data.args === null || typeof data.args !== "object" || Array.isArray(data.args)) return { error: "pass args as an object" }
      const toolset = ["toolset.list", "toolset.load", "toolset.unload"].includes(data.name) ? runToolset(data.name, data.args) : null
      if (toolset !== null) {
        if (data.name !== "toolset.list" && data.session !== session) return { error: "schema loaded for a different session" }
        return toolset
      }
      const entry = byOperation.get(data.name)
      if (entry === undefined) return { error: `unknown_operation: ${data.name}` }
      if (entry.grant !== "" && !grants.has(entry.grant)) return fail("Session does not hold this grant", { capability: entry.grant, operation: entry.name })
      if (data.name === "scene.query") return ok({ rows: [{ id: "camera", name: "Opening" }], total: 1, revision: "r_fake" })
      if (data.name === "project.validate") return ok({ verdict: "pass", issues: [], revision: "r_fake" })
      return ok({ ok: true, operation: data.name, revision: "r_fake" })
    }
    const entry = byName.get(tool)
    if (entry === undefined) return { error: "unknown tool" }
    if (!fixed.has(entry.operation) && data.session !== session) return { error: "schema loaded for a different session. Attach or call by registry name" }
    if (["toolset.list", "toolset.load", "toolset.unload"].includes(entry.operation)) return runToolset(entry.operation, data)
    if (entry.grant !== "" && !grants.has(entry.grant)) return fail("Session does not hold this grant", { capability: entry.grant, operation: entry.operation })
    if (entry.operation === "scene.query") return ok({ rows: [{ id: "camera", name: "Opening" }], total: 1, revision: "r_fake" })
    return ok({ ok: true, operation: entry.operation, revision: "r_fake" })
  }

  const handle = (message) => {
    if (message.jsonrpc !== "2.0" || typeof message.method !== "string") return { jsonrpc: "2.0", id: message.id ?? null, error: { code: -32600, message: "Invalid request" } }
    if (message.id === undefined) return null
    const params = message.params ?? {}
    if (message.method === "initialize") {
      const version = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"].includes(params.protocolVersion) ? params.protocolVersion : "2025-11-25"
      return {
        jsonrpc: "2.0",
        id: message.id,
        result: {
          protocolVersion: version,
          capabilities: { tools: { listChanged: true } },
          serverInfo: { name: "psychoengine", version: fixture.version, title: "PsychoEngine" },
          instructions: "Fake PsychoEngine MCP server for tests.",
        },
      }
    }
    if (message.method === "ping") return { jsonrpc: "2.0", id: message.id, result: {} }
    if (message.method === "tools/list") {
      listed = true
      return { jsonrpc: "2.0", id: message.id, result: { tools: currentTools(), _meta: { "engine/session": session, "engine/schema": "fake-schema-digest" } } }
    }
    if (message.method === "tools/call") {
      const tool = typeof params.name === "string" ? params.name : ""
      const knownNames = new Set(currentTools().map((entry) => entry.name))
      if (!knownNames.has(tool)) return { jsonrpc: "2.0", id: message.id, error: { code: -32602, message: "unknown tool" } }
      const result = execute(tool, params)
      if (result.error !== undefined) return { jsonrpc: "2.0", id: message.id, error: { code: -32602, message: result.error } }
      return { jsonrpc: "2.0", id: message.id, result }
    }
    return { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } }
  }

  let buffer = ""
  process.stdin.setEncoding("utf8")
  process.stdin.on("data", (chunk) => {
    buffer += chunk
    let index = buffer.indexOf("\n")
    while (index !== -1) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (line !== "") {
        let message
        try {
          message = JSON.parse(line)
        } catch {
          emit({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })
          index = buffer.indexOf("\n")
          continue
        }
        const response = handle(message)
        if (response !== null) emit(response)
        if (notify) {
          notify = false
          emit({ jsonrpc: "2.0", method: "notifications/tools/list_changed" })
        }
      }
      index = buffer.indexOf("\n")
    }
  })
  process.stdin.on("end", () => {
    process.exitCode = 0
  })
} else {
  process.stderr.write(`fake-pe: unsupported ${args.join(" ")}\n`)
  process.exit(2)
}
