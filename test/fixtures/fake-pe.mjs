#!/usr/bin/env node
// A deterministic, synthetic stand-in for the PsychoEngine 0.2.2 CLI and MCP server, used by unit and host tests.
// It never contacts a provider, downloads a runtime or touches a path outside the configured synthetic root.
import { appendFileSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { dirname, join, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const here = dirname(fileURLToPath(import.meta.url))
const selfPath = realpathSync(fileURLToPath(import.meta.url))
const fixture = JSON.parse(readFileSync(join(here, "live-tools.json"), "utf8"))
const domainCounts = new Map()
for (const tool of fixture.tools) domainCounts.set(tool.domain, (domainCounts.get(tool.domain) ?? 0) + 1)
const domainInventory = [...domainCounts.entries()]
  .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  .map(([domain, count]) => ({ domain, count }))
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
    offline: true,
    autoInstall: false,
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
  let rootDir = null
  const requestedTools = []
  let grants = new Set(["read", "stage", "commit", "execute", "acquire", "native"])
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index]
    if (arg === "--direct") directAll = true
    else if (arg === "--no-output-schema") output = false
    else if (arg === "--session") session = args[++index] ?? null
    else if (arg === "--tools") requestedTools.push(...(args[++index] ?? "").split(",").filter(Boolean))
    else if (arg === "--grants") grants = new Set((args[++index] ?? "").split(",").filter(Boolean))
    else if (arg === "--root") {
      const value = args[++index] ?? null
      rootDir = value === null || value === "" ? null : resolve(value)
    }
  }
  const loaded = new Set(requestedTools.filter((domain) => domain !== "*"))
  if (requestedTools.includes("*")) directAll = true
  const fixed = new Set(["guide", "search", "describe", "session.open", "session.list", "session.attach", "script.run"])
  const byName = new Map(fixture.tools.map((tool) => [tool.name, tool]))
  const byOperation = new Map(fixture.tools.map((tool) => [tool.operation, tool]))
  const stateDir = process.env.ENGINE_STATE ?? null
  const effectsFile = stateDir === null ? null : join(stateDir, "fake-effects.jsonl")
  const callsFile = stateDir === null ? null : join(stateDir, "fake-calls.jsonl")
  const syntheticStateFile = stateDir === null ? null : join(stateDir, "fake-state.json")
  const previewAsset = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="#3454bc"/></svg>\n'
  let listed = false
  let notify = false
  let revision = 0
  const applied = new Map()
  const syntheticState = (() => {
    const initial = { revision: "r_0", operations: {}, toolset: { loaded: [], grants: [...grants].sort() } }
    if (syntheticStateFile === null) return initial
    try {
      const parsed = JSON.parse(readFileSync(syntheticStateFile, "utf8"))
      return {
        revision: typeof parsed.revision === "string" ? parsed.revision : "r_0",
        operations: parsed.operations !== null && typeof parsed.operations === "object" && !Array.isArray(parsed.operations) ? parsed.operations : {},
        toolset: parsed.toolset !== null && typeof parsed.toolset === "object" ? parsed.toolset : initial.toolset,
      }
    } catch {
      return initial
    }
  })()

  const revisionId = () => `r_${revision}`

  const recordSyntheticState = (operation) => {
    if (syntheticStateFile === null) return
    syntheticState.operations[operation] = (Number.isInteger(syntheticState.operations[operation]) ? syntheticState.operations[operation] : 0) + 1
    syntheticState.revision = revisionId()
    syntheticState.toolset = { loaded: [...loaded].sort(), grants: [...grants].sort() }
    mkdirSync(dirname(syntheticStateFile), { recursive: true })
    writeFileSync(syntheticStateFile, `${JSON.stringify(syntheticState, null, 2)}\n`)
  }

  const recordEffect = (entry) => {
    if (effectsFile === null) return
    mkdirSync(dirname(effectsFile), { recursive: true })
    appendFileSync(effectsFile, `${JSON.stringify({ ...entry, revision: revisionId() })}\n`)
  }

  const recordCallStart = (entry) => {
    if (callsFile === null) return undefined
    mkdirSync(dirname(callsFile), { recursive: true })
    const record = { ...entry, revision: revisionId() }
    appendFileSync(callsFile, `${JSON.stringify(record)}\n`)
    return record
  }

  const recordCallFinish = (record, outcome) => {
    if (callsFile === null || record === undefined) return
    const lines = readFileSync(callsFile, "utf8")
      .split("\n")
      .filter((line) => line !== "")
    const last = JSON.parse(lines.at(-1))
    lines[lines.length - 1] = JSON.stringify({ ...last, ...outcome })
    writeFileSync(callsFile, `${lines.join("\n")}\n`)
  }

  const withinRoot = (candidate) => {
    if (rootDir === null) return true
    const inside = relative(rootDir, candidate)
    return inside === "" || (inside !== ".." && !inside.startsWith(`..${sep}`) && !inside.startsWith(sep))
  }

  const scopedPath = (data) => {
    if (rootDir === null) return null
    if (typeof data.path === "string" && data.path !== "") return resolve(rootDir, data.path)
    if (typeof data.output === "string" && data.output !== "") return resolve(rootDir, data.output)
    return null
  }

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
    if (session === "s_unknown") {
      const unknown = {
        name: "mystery_tool",
        description: "Synthetic unclassified tool that is not in the pinned expansion.",
        inputSchema: { type: "object", properties: {} },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
      }
      if (output) unknown.outputSchema = { type: "object", additionalProperties: true }
      tools.push(unknown)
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
  const fail = (message, code = "capability_denied", extra = {}) => ({
    content: [{ type: "text", text: JSON.stringify({ ok: false, code, message, ...extra }) }],
    isError: true,
  })

  const canonical = (value) => {
    if (Array.isArray(value)) return value.map(canonical)
    if (value !== null && typeof value === "object") {
      return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]))
    }
    return value
  }
  const fingerprint = (operation, data) => JSON.stringify([operation, session, canonical(data)])
  const replayLookup = (operation, data) => {
    if (typeof data.requestKey !== "string" || data.requestKey === "") {
      return { response: fail("requestKey is required for non-read operations", "request_key_required", { operation }) }
    }
    const existing = applied.get(data.requestKey)
    if (existing !== undefined) {
      const current = fingerprint(operation, data)
      if (existing.fingerprint !== current) {
        return { response: fail("requestKey was already used for a different operation, argument or session", "request_key_conflict", { operation }) }
      }
      return { response: existing.result, key: data.requestKey, fingerprint: current }
    }
    return { key: data.requestKey, fingerprint: fingerprint(operation, data) }
  }
  const replayStore = (lookup, result) => {
    applied.set(lookup.key, { fingerprint: lookup.fingerprint, result })
  }

  const runToolset = (operation, data, tool) => {
    if (operation === "toolset.list") {
      return ok({
        session: session,
        domains: domainInventory.map(({ domain, count }) => ({
          domain,
          count,
          permitted: count,
          loaded: loaded.has(domain),
        })),
        loaded: [...loaded].sort(),
        grants: [...grants].sort(),
        compact: ["guide", "search", "describe", "session.open", "session.list", "session.attach", "script.run"],
        generic: "call",
      })
    }
    if (operation === "toolset.load" || operation === "toolset.unload") {
      const lookup = replayLookup(operation, data)
      if (lookup.response !== undefined) return lookup.response
      const names = Array.isArray(data.domains) ? data.domains : []
      if (names.length === 0) return fail("supply 1 to 128 registry domains")
      for (const name of names) {
        if (operation === "toolset.load") loaded.add(name)
        else loaded.delete(name)
      }
      if (listed) notify = true
      recordSyntheticState(operation)
      recordEffect({ tool, operation, class: "write", requestKey: data.requestKey })
      const result = ok({ session, loaded: [...loaded], requestKey: data.requestKey, added: operation === "toolset.load" ? names : [], removed: operation === "toolset.unload" ? names : [] })
      replayStore(lookup, result)
      return result
    }
    return null
  }

  const perform = (tool, entry, data) => {
    const operation = entry.operation
    if (["toolset.list", "toolset.load", "toolset.unload"].includes(operation)) return runToolset(operation, data, tool)
    if (entry.grant !== "" && !grants.has(entry.grant)) {
      return fail("Session does not hold this grant", "capability_denied", { capability: entry.grant, operation })
    }
    if (operation === "scene.query") return ok({ rows: [{ id: "camera", name: "Opening" }], total: 1, revision: revisionId() })
    if (operation === "scene.plan") {
      return ok({ ok: true, operation, preview: true, revision: revisionId(), ops: Array.isArray(data.ops) ? data.ops : [], effects: 0 })
    }
    if (operation === "project.validate") return ok({ verdict: "pass", issues: [], revision: revisionId() })
    if (entry.class === "read") {
      return ok({ ok: true, operation, revision: revisionId(), ...(operation === "film.preflight" ? { ready: true, preview: false } : {}) })
    }
    const requestKey = typeof data.requestKey === "string" && data.requestKey !== "" ? data.requestKey : undefined
    const lookup = replayLookup(operation, data)
    if (lookup.response !== undefined) return lookup.response
    const target = scopedPath(data)
    if (target !== null && !withinRoot(target)) {
      return fail(`the path is outside the configured project root`, "path_outside_root", { operation })
    }
    if ((operation === "scene.patch" || operation === "tx.commit") && typeof data.base === "string" && data.base !== revisionId()) {
      return fail(`base revision ${data.base} does not match current revision ${revisionId()}`, "revision_conflict", { operation, expected: revisionId() })
    }
    let extra = {}
    if (operation === "render.capture") {
      const output = target ?? (rootDir === null ? null : resolve(rootDir, "previews", "fake-preview.svg"))
      if (output !== null && rootDir !== null) {
        mkdirSync(dirname(output), { recursive: true })
        writeFileSync(output, previewAsset)
      }
      extra = { outputPath: output ?? "previews/fake-preview.svg", previewAsset: "synthetic-svg" }
    } else if (operation === "project.create" && target !== null) {
      mkdirSync(target, { recursive: true })
      extra = { project: target }
    } else if ((operation === "export.web" || operation === "render.export") && target !== null) {
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, previewAsset)
      extra = { outputPath: target }
    }
    if (operation === "scene.patch" || operation === "tx.commit") revision += 1
    const result = ok({
      ok: true,
      operation,
      revision: revisionId(),
      ...(requestKey === undefined ? {} : { requestKey }),
      ...extra,
    })
    replayStore(lookup, result)
    recordSyntheticState(operation)
    recordEffect({
      tool,
      operation,
      class: entry.class,
      ...(requestKey === undefined ? {} : { requestKey }),
      ...(target === null ? {} : { path: target }),
    })
    return result
  }

  const execute = (tool, params) => {
    const data = params.arguments ?? {}
    if (tool === "pkg_score_step" || tool === "mystery_tool") {
      if (session === null || data.session !== session) return { error: "authoring tool belongs to a different session" }
      const lookup = replayLookup(tool, data)
      if (lookup.response !== undefined) return { result: lookup.response }
      recordEffect({ tool, operation: tool, class: "write", requestKey: data.requestKey })
      const result = ok({ ok: true, tool, operation: tool, requestKey: data.requestKey, synthetic: true })
      replayStore(lookup, result)
      return { result }
    }
    if (tool === "call") {
      if (data === null || typeof data !== "object" || Array.isArray(data)) return { error: "unexpected call argument" }
      for (const key of Object.keys(data)) if (!["name", "args", "session"].includes(key)) return { error: "unexpected call argument" }
      if (typeof data.name !== "string") return { error: "missing name" }
      if (data.args === null || typeof data.args !== "object" || Array.isArray(data.args)) return { error: "pass args as an object" }
      if (["toolset.list", "toolset.load", "toolset.unload"].includes(data.name)) {
        if (data.name !== "toolset.list" && data.session !== session) return { error: "schema loaded for a different session" }
        const result = runToolset(data.name, data.args, "call")
        return { result }
      }
      const entry = byOperation.get(data.name)
      if (entry === undefined) return { error: `unknown_operation: ${data.name}` }
      if (!fixed.has(entry.operation) && data.session !== session) return { error: "schema loaded for a different session. Attach or call by registry name" }
      return { result: perform("call", entry, data.args) }
    }
    const entry = byName.get(tool)
    if (entry === undefined) return { error: "unknown tool" }
    if (!fixed.has(entry.operation) && data.session !== session) return { error: "schema loaded for a different session. Attach or call by registry name" }
    return { result: perform(tool, entry, data) }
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
          instructions: "Fake PsychoEngine MCP server for synthetic tests.",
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
      const callArguments = params.arguments !== null && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? params.arguments : {}
      const requestedOperation = tool === "call" && typeof callArguments.name === "string" ? callArguments.name : (byName.get(tool)?.operation ?? null)
      const attempt = recordCallStart({
        tool,
        operation: requestedOperation,
        session,
        arguments: params.arguments,
      })
      const knownNames = new Set(currentTools().map((entry) => entry.name))
      if (!knownNames.has(tool)) {
        recordCallFinish(attempt, { error: "unknown tool", isError: true })
        return { jsonrpc: "2.0", id: message.id, error: { code: -32602, message: "unknown tool" } }
      }
      const result = execute(tool, params)
      if (result.error !== undefined) {
        recordCallFinish(attempt, { error: result.error, isError: true })
        return { jsonrpc: "2.0", id: message.id, error: { code: -32602, message: result.error } }
      }
      const answer = result.result
      let code = null
      if (answer?.isError) {
        try {
          const parsed = JSON.parse(answer?.content?.[0]?.text ?? "{}")
          code = typeof parsed.code === "string" ? parsed.code : null
        } catch {
          code = null
        }
      }
      recordCallFinish(attempt, {
        isError: answer?.isError === true,
        ...(code === null ? {} : { code }),
      })
      return { jsonrpc: "2.0", id: message.id, result: answer }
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
