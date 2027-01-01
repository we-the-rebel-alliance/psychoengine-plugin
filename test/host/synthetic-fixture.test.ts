/**
 * Model-free packed host proof for the programmatic PsychoEngine synthetic fixture boundary.
 *
 * The candidate tarball's dist/index.js is compared byte for byte and by SHA-256 with the checkout and installed
 * package before the embedded OpenCode 2.6.7 host loads it. The real plugin callbacks, host MCP doors and permission
 * gate are exercised against the deterministic fake-pe synthetic transport and the shared independent route model:
 * exact complete answers, full ordered call/effect traces including refused calls, complete state and path tree deltas,
 * replay with one recorded transport attempt and no second effect, explicit scoped permission decline and approved
 * once with no dispatch before approval, restricted-route refusal, and negative controls for wrong session, keyless,
 * unknown, conflict and escaped calls. The pinned v0.8.3 conformance worker is not run and no live provider, native
 * binary, install outside the disposable pack or model is used.
 */
import "./isolate.js"
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { evaluate } from "@we-the-rebel-alliance/plugin-contract/access"
import {
  expectedPathTree,
  expectedStateAfter,
  fakePe,
  jsonLines,
  rawState,
  repo,
  syntheticState,
  treeState,
} from "../support/route-model.js"
import { startHost } from "./harness.js"

const work = realpathSync(mkdtempSync(join(repo, "test", ".synthetic-fixture-host-")))
const sourceVersion = (JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { version: string }).version
let packageDir = ""
let packedEntry: Buffer
let sourceEntry: Buffer

const OPEN = [{ action: "*", resource: "*", effect: "allow" as const }]
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

interface ParentLaunchRecord {
  readonly action: string
  readonly command: readonly string[]
  readonly [key: string]: unknown
}

function parentLaunchRecord(command: unknown): ParentLaunchRecord | undefined {
  let parts: readonly unknown[] | undefined
  if (Array.isArray(command)) parts = command
  else if (command !== null && typeof command === "object") {
    const nested = (command as { readonly cmd?: unknown }).cmd
    if (Array.isArray(nested)) parts = nested
  } else if (typeof command === "string") {
    parts = [command]
  }
  if (parts === undefined || parts.some((part) => typeof part !== "string")) return undefined
  const cmd = parts as readonly string[]
  const wrapper = cmd.findIndex((part) => part.endsWith("/bin/mcp.mjs"))
  if (wrapper !== -1) return { action: "mcp", command: cmd }
  const fake = cmd.findIndex((part) => part === fakePe || part.endsWith("/fake-pe.mjs"))
  if (fake === -1) return undefined
  const fakeCommand = cmd.slice(fake)
  if (fakeCommand[1] === "version") return { action: "version", command: fakeCommand }
  if (fakeCommand[1] === "doctor") return { action: "doctor", command: fakeCommand }
  if (fakeCommand[1] === "browser" && fakeCommand[2] === "status") return { action: "browser.status", command: fakeCommand }
  if (fakeCommand[1] === "--input-type=module" && fakeCommand[2] === "--eval" && typeof fakeCommand[3] === "string") {
    return { action: "webgpu", command: [...fakeCommand.slice(0, 3), "<webgpu-probe>"] }
  }
  return { action: "other", command: fakeCommand }
}

function traceParentLaunches(file: string): () => void {
  const originalSpawn = Bun.spawn
  const originalSpawnSync = Bun.spawnSync
  Bun.spawn = function (...args: Parameters<typeof Bun.spawn>) {
    const record = parentLaunchRecord(args[0])
    if (record !== undefined) appendFileSync(file, `${JSON.stringify(record)}\n`)
    return Reflect.apply(originalSpawn, Bun, args) as ReturnType<typeof Bun.spawn>
  } as typeof Bun.spawn
  Bun.spawnSync = function (...args: Parameters<typeof Bun.spawnSync>) {
    const record = parentLaunchRecord(args[0])
    if (record !== undefined) appendFileSync(file, `${JSON.stringify(record)}\n`)
    return Reflect.apply(originalSpawnSync, Bun, args) as ReturnType<typeof Bun.spawnSync>
  } as typeof Bun.spawnSync
  return () => {
    Bun.spawn = originalSpawn
    Bun.spawnSync = originalSpawnSync
  }
}

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex")
}

type Host = Awaited<ReturnType<typeof startHost>>
type RpcAnswer = { readonly ok: true; readonly output: unknown } | { readonly ok: false; readonly code: string; readonly message: string }
type ToolAnswer = { readonly ok: true; readonly output: unknown } | { readonly ok: false; readonly code?: string | undefined; readonly message: string }

function rpc(host: Host, sessionID: string, method: string, args: Record<string, unknown>): Promise<RpcAnswer> {
  return (async () => {
    try {
      const answer = (await host.client.rpc.call({
        rpcID: "psychoengine",
        method,
        input: { sessionID, input: args as never },
        location: host.location,
      })) as { output?: unknown } | undefined
      return { ok: true as const, output: answer?.output }
    } catch (cause) {
      const error = cause as { type?: string; code?: string; message?: string; data?: { code?: string; message?: string } }
      const message = [error.message, error.data?.message].filter((part): part is string => typeof part === "string").join(" ")
      const code =
        error.data?.code ?? error.code ?? /(?:^|\s)([A-Z][A-Z0-9_]+):/.exec(message)?.[1] ?? error.type ?? "UNAVAILABLE"
      return { ok: false as const, code, message }
    }
  })()
}

async function toolInvoker(host: Host, sessionID: string) {
  const listed = new Map((await host.probe().tool.list()).map((tool) => [tool.id, tool]))
  const context = {
    sessionID,
    agent: "build",
    messageID: sessionID,
    id: sessionID,
    progress: async () => undefined,
    signal: new AbortController().signal,
    tool: {
      call: async () => {
        throw new Error("unexpected nested tool call")
      },
    },
  }
  return async (id: string, input: Record<string, unknown>): Promise<ToolAnswer> => {
    const tool = listed.get(id)
    expect(tool, id).toBeDefined()
    try {
      const result = (await tool!.execute(input, context as never)) as { output?: unknown }
      return { ok: true as const, output: result?.output }
    } catch (error) {
      const strings: string[] = []
      const seen = new Set<object>()
      const visit = (value: unknown, depth: number): void => {
        if (depth > 4 || value === null || value === undefined) return
        if (typeof value === "string") {
          if (value !== "") strings.push(value)
          return
        }
        if (typeof value !== "object" || seen.has(value)) return
        seen.add(value)
        if (value instanceof Error) {
          if (value.name !== "" && value.name !== "Error") strings.push(value.name)
          if (value.message !== "") strings.push(value.message)
          const record = value as unknown as Record<string, unknown>
          for (const key of ["cause", "error", "data", "metadata", "failure", "_tag", "code", "type", "reason"]) {
            if (Object.hasOwn(record, key)) visit(record[key], depth + 1)
          }
          return
        }
        for (const [key, held] of Object.entries(value as Record<string, unknown>)) {
          if (typeof held === "string") {
            if (["message", "code", "type", "name", "_tag", "reason", "error"].includes(key) || strings.length === 0) {
              if (held !== "") strings.push(held)
            }
          } else {
            visit(held, depth + 1)
          }
        }
      }
      visit(error, 0)
      let code: string | undefined
      if (typeof error === "object" && error !== null) {
        const record = error as Record<string, unknown>
        const data = typeof record["data"] === "object" && record["data"] !== null ? (record["data"] as Record<string, unknown>) : undefined
        if (typeof data?.["code"] === "string") code = data["code"]
        else if (typeof record["code"] === "string") code = record["code"]
      }
      const message = [...new Set(strings)].join(" ") || String(error)
      return { ok: false as const, code, message }
    }
  }
}

interface PermissionRequest {
  readonly id: string
  readonly action: string
  readonly resources: readonly string[]
}

interface PermissionResponder {
  readonly replied: () => number
  readonly requests: () => readonly PermissionRequest[]
  readonly decisions: () => readonly string[]
  readonly stop: () => Promise<void>
}

function answerPermissions(
  host: Host,
  sessionID: string,
  expectedAction: string,
  expectedResources: readonly string[],
  decision: "once" | "reject",
  beforeReply?: (request: PermissionRequest) => void | Promise<void>,
): PermissionResponder {
  const permissions = (host.client as unknown as {
    readonly permission?: {
      list(input: { readonly sessionID: string }): Promise<unknown>
      reply(input: { readonly sessionID: string; readonly requestID: string; readonly decision: "once" | "always" | "reject" }): Promise<unknown>
    }
  }).permission
  if (permissions === undefined) throw new Error("the host has no permission API")
  let replied = 0
  let done = false
  let loopError: unknown
  const seen = new Set<string>()
  const requests: PermissionRequest[] = []
  const decisions: string[] = []
  const loop = (async () => {
    try {
      while (!done && replied < 1) {
        const listed = await permissions.list({ sessionID })
        const rows = (Array.isArray(listed) ? listed : ((listed as { readonly data?: unknown[] } | undefined)?.data ?? [])) as readonly Record<string, unknown>[]
        for (const row of rows) {
          const id = row["id"]
          const action = row["action"]
          const resources = row["resources"]
          if (typeof id !== "string" || typeof action !== "string" || !Array.isArray(resources) || resources.some((entry) => typeof entry !== "string")) {
            throw new Error("the host returned a malformed permission request")
          }
          if (action !== expectedAction) throw new Error(`the host asked ${action}, not the scoped ${expectedAction}`)
          if (JSON.stringify(resources) !== JSON.stringify(expectedResources)) {
            throw new Error(`the host asked resources ${JSON.stringify(resources)}, not the exact ${JSON.stringify(expectedResources)} for ${expectedAction}`)
          }
          if (seen.has(id)) continue
          seen.add(id)
          const request: PermissionRequest = { id, action, resources: [...(resources as string[])] }
          requests.push(request)
          if (beforeReply !== undefined) await beforeReply(request)
          await permissions.reply({ sessionID, requestID: id, decision })
          decisions.push(decision)
          replied += 1
          break
        }
        if (!done && replied < 1) await sleep(5)
      }
    } catch (error) {
      loopError = error
      const pending = requests.at(-1)
      if (pending !== undefined) {
        await permissions.reply({ sessionID, requestID: pending.id, decision: "reject" }).catch(() => undefined)
      }
    }
  })()
  return {
    replied: () => replied,
    requests: () => requests,
    decisions: () => decisions,
    stop: async () => {
      done = true
      await loop
      if (loopError !== undefined) throw loopError
    },
  }
}

async function assertNoModelStarted(host: Host, sessionID: string): Promise<void> {
  const messages = await host.client.session.context({ sessionID })
  expect(messages.filter((message) => message.type === "assistant"), "no assistant/model turn started").toEqual([])
  const inbox = await host.client.session.inbox.list({ sessionID })
  expect(inbox, "no queued model prompt").toEqual([])
}

async function startPackedFixtureHost(stateDir: string, projectRoot: string, options: Record<string, unknown> = {}) {
  return startHost({
    packageDir,
    options: { tools: "*", session: "s_fake", stateDir, projectRoot, ...options },
    toolCount: 320,
  })
}

function expectedReport(projectRoot: string) {
  const wrapper = join(packageDir, "bin", "mcp.mjs")
  const command = `${wrapper} ${fakePe} mcp --session s_fake --direct --root ${projectRoot}`
  return {
    version: sourceVersion,
    state: "connected",
    source: { type: "plugin", command },
    host: { version: "2.6.7", range: "2.6.7", tested: false },
    binary: { path: fakePe, version: "0.2.2", source: "option", verified: false, tested: true, supported: true },
    doctor: {
      ready: true,
      version: "0.2.2",
      mode: "distribution",
      inventory: { verified: true, files: 766 },
      player: { ready: true },
      skillReady: true,
      reason: null,
    },
    browser: {
      available: true,
      ready: true,
      host: "macos-aarch64",
      components: {
        node: { ready: true, version: "24.24.0" },
        playwright: { ready: true, version: "1.62.1" },
        chromium: { ready: true, version: "151.0.7922.34" },
      },
      webgpu: { available: true, adapter: "fake metal-3", reason: null },
      downloadBytes: 0,
      reason: null,
    },
    tools: 320,
    unknownCount: 0,
    unknownTools: [],
    unguardedAgents: [],
    access: { run: 318, ask: 0, off: 0 },
    accessMode: "all",
    problems: [],
    nextStep: "Nothing to do.",
  }
}

function expectedStatus() {
  return {
    name: "psychoengine",
    version: sourceVersion,
    host: {
      version: "2.6.7",
      range: "2.6.7",
      tested: [],
      note: "OpenCode 2.6.7 is the supported target for psychoengine, and has not been recorded as tested yet.",
    },
    state: "ready",
    accounts: [],
    unguardedAgents: [],
    nextStep: null,
  }
}

function trace(callsFile: string, effectsFile: string, stateDir: string, projectRoot: string) {
  return {
    calls: jsonLines(callsFile),
    effects: jsonLines(effectsFile),
    rawState: rawState(stateDir),
    state: syntheticState(stateDir),
    tree: treeState(projectRoot),
  }
}

beforeAll(() => {
  chmodSync(fakePe, 0o755)
  chmodSync(join(repo, "bin", "mcp.mjs"), 0o755)
  if (!existsSync(join(repo, "dist", "index.js"))) execFileSync(process.execPath, [join(repo, "scripts", "build.mjs")], { cwd: repo })
  sourceEntry = readFileSync(join(repo, "dist", "index.js"))
  const out = execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", work], { cwd: repo, encoding: "utf8" })
  const tarball = join(work, out.trim().split("\n").at(-1)!)
  packedEntry = execFileSync("tar", ["-xzOf", tarball, "package/dist/index.js"], { maxBuffer: 16 * 1024 * 1024 }) as Buffer
  const clean = join(work, "clean")
  mkdirSync(clean, { recursive: true })
  writeFileSync(join(clean, "package.json"), JSON.stringify({ name: "fixture-host", private: true, version: "0.0.0" }))
  execFileSync("npm", ["install", "--ignore-scripts", "--offline", "--no-audit", "--no-fund", "--no-package-lock", tarball], {
    cwd: clean,
    encoding: "utf8",
    timeout: 60_000,
  })
  packageDir = join(clean, "node_modules", "@we-the-rebel-alliance", "psychoengine-plugin")
})

afterAll(() => rmSync(work, { recursive: true, force: true }))

setDefaultTimeout(300_000)

describe("the packed PsychoEngine fixture boundary in OpenCode 2.6.7", () => {
  test("byte-checks the packed entry and proves packed plugin callbacks, exact answers, ordered traces, state deltas, replay and refusals", async () => {
    expect(Buffer.compare(packedEntry, sourceEntry), "packed dist/index.js equals checkout bytes").toBe(0)
    expect(sha256(packedEntry), "packed entry SHA-256").toBe(sha256(sourceEntry))
    const installedEntry = readFileSync(join(packageDir, "dist", "index.js"))
    expect(Buffer.compare(installedEntry, sourceEntry), "installed dist/index.js equals checkout bytes").toBe(0)
    expect((JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as { version: string }).version).toBe(sourceVersion)

    const directory = join(work, "routes")
    const stateDir = join(directory, "state")
    const projectRoot = join(directory, "project")
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(projectRoot, { recursive: true })
    const callsFile = join(stateDir, "fake-calls.jsonl")
    const effectsFile = join(stateDir, "fake-effects.jsonl")
    const host = await startPackedFixtureHost(stateDir, projectRoot)
    const expectedCalls: Record<string, unknown>[] = []
    const expectedEffects: Record<string, unknown>[] = []
    const expectTrace = (label: string) => {
      expect(jsonLines(callsFile), `${label} ordered call trace`).toEqual(expectedCalls)
      expect(jsonLines(effectsFile), `${label} ordered effect trace`).toEqual(expectedEffects)
    }
    try {
      const allowSession = await host.client.sessions.create({ agent: "build", location: host.location, permissions: OPEN })
      await assertNoModelStarted(host, allowSession.id)
      const status = await rpc(host, allowSession.id, "status", {})
      expect(status.ok, status.ok ? "" : status.message).toBe(true)
      if (status.ok) expect(status.output).toEqual(expectedStatus())
      const report = await rpc(host, allowSession.id, "report", {})
      expect(report.ok, report.ok ? "" : report.message).toBe(true)
      if (report.ok) expect(report.output).toEqual(expectedReport(projectRoot))
      expectTrace("status and report")
      expect(trace(callsFile, effectsFile, stateDir, projectRoot)).toEqual({
        calls: [],
        effects: [],
        rawState: null,
        state: { revision: "r_0", operations: {}, toolset: { loaded: [], grants: ["acquire", "commit", "execute", "native", "read", "stage"] } },
        tree: {},
      })

      const invalidStatus = await rpc(host, allowSession.id, "status", { unexpected: true })
      expect(invalidStatus.ok).toBe(false)
      if (!invalidStatus.ok) expect(invalidStatus.code).toBe("rpc.invalid_input")
      expectTrace("invalid status")

      const invoke = await toolInvoker(host, allowSession.id)

      const wrongSessionArgs = {}
      const wrongSession = await invoke("psychoengine_scene_query", wrongSessionArgs)
      expect(wrongSession.ok, "wrong session refused before any success").toBe(false)
      if (!wrongSession.ok) expect(wrongSession.message).toMatch(/different session/i)
      expectedCalls.push({
        tool: "scene_query",
        operation: "scene.query",
        session: "s_fake",
        arguments: wrongSessionArgs,
        error: "schema loaded for a different session. Attach or call by registry name",
        isError: true,
        revision: "r_0",
      })
      expectTrace("direct wrong session before success")
      expect(rawState(stateDir)).toBeNull()
      expect(treeState(projectRoot)).toEqual({})

      const read = await invoke("psychoengine_call", { name: "scene.query", session: "s_fake", args: {} })
      expect(read.ok, read.ok ? "" : read.message).toBe(true)
      if (read.ok) expect(read.output).toEqual({ rows: [{ id: "camera", name: "Opening" }], total: 1, revision: "r_0" })
      expectedCalls.push({
        tool: "call",
        operation: "scene.query",
        session: "s_fake",
        arguments: { name: "scene.query", session: "s_fake", args: {} },
        isError: false,
        revision: "r_0",
      })
      expectTrace("call read")
      expect(rawState(stateDir)).toBeNull()
      expect(treeState(projectRoot)).toEqual({})

      const beforeWriteState = structuredClone(syntheticState(stateDir))
      const writeArgs = { name: "scene.patch", session: "s_fake", args: { ops: [], requestKey: "host-call-patch" } }
      const write = await invoke("psychoengine_call", writeArgs)
      expect(write.ok, write.ok ? "" : write.message).toBe(true)
      if (write.ok) expect(write.output).toEqual({ ok: true, operation: "scene.patch", revision: "r_1", requestKey: "host-call-patch" })
      expectedCalls.push({ tool: "call", operation: "scene.patch", session: "s_fake", arguments: writeArgs, isError: false, revision: "r_0" })
      expectedEffects.push({ tool: "call", operation: "scene.patch", class: "write", requestKey: "host-call-patch", revision: "r_1" })
      expectTrace("call write")
      expect(jsonLines(callsFile).at(-1)?.revision, "call attempt revision precedes the effect").toBe("r_0")
      expect(jsonLines(effectsFile).at(-1)?.revision, "effect revision follows the write").toBe("r_1")
      const expectedAfterWrite = expectedStateAfter(beforeWriteState, "scene.patch")
      expect(syntheticState(stateDir), "complete state delta after dispatcher write").toEqual(expectedAfterWrite)
      expect(treeState(projectRoot)).toEqual({})
      const rawAfterWrite = rawState(stateDir)

      const replay = await invoke("psychoengine_call", writeArgs)
      expect(replay.ok, "replay responded").toBe(true)
      if (replay.ok && write.ok) expect(replay.output).toEqual(write.output)
      expectedCalls.push({ tool: "call", operation: "scene.patch", session: "s_fake", arguments: writeArgs, isError: false, revision: "r_1" })
      expectTrace("call replay")
      expect(rawState(stateDir), "replay leaves raw state unchanged").toBe(rawAfterWrite)

      const conflictArgs = { name: "scene.patch", session: "s_fake", args: { ops: [{ op: "changed" }], requestKey: "host-call-patch" } }
      const conflict = await invoke("psychoengine_call", conflictArgs)
      expect(conflict.ok, "conflicting key refused").toBe(false)
      if (!conflict.ok) expect(conflict.message).toMatch(/request_key_conflict/)
      expectedCalls.push({
        tool: "call",
        operation: "scene.patch",
        session: "s_fake",
        arguments: conflictArgs,
        isError: true,
        code: "request_key_conflict",
        revision: "r_1",
      })
      expectTrace("call key conflict")
      expect(rawState(stateDir)).toBe(rawAfterWrite)
      expect(treeState(projectRoot)).toEqual({})

      const unknownArgs = { name: "unknown.operation", session: "s_fake", args: {} }
      const unknown = await invoke("psychoengine_call", unknownArgs)
      expect(unknown.ok, "unknown operation refused").toBe(false)
      if (!unknown.ok) expect(unknown.message).toMatch(/unknown_operation/)
      expectedCalls.push({
        tool: "call",
        operation: "unknown.operation",
        session: "s_fake",
        arguments: unknownArgs,
        error: "unknown_operation: unknown.operation",
        isError: true,
        revision: "r_1",
      })
      expectTrace("call unknown operation")
      expect(rawState(stateDir)).toBe(rawAfterWrite)
      expect(treeState(projectRoot)).toEqual({})

      const keylessArgs = { name: "scene.patch", session: "s_fake", args: { ops: [] } }
      const keyless = await invoke("psychoengine_call", keylessArgs)
      expect(keyless.ok, "keyless write refused").toBe(false)
      if (!keyless.ok) expect(keyless.message).toMatch(/request_key_required/)
      expectedCalls.push({
        tool: "call",
        operation: "scene.patch",
        session: "s_fake",
        arguments: keylessArgs,
        isError: true,
        code: "request_key_required",
        revision: "r_1",
      })
      expectTrace("call keyless write")
      expect(rawState(stateDir)).toBe(rawAfterWrite)
      expect(treeState(projectRoot)).toEqual({})

      const extraArgs = { name: "scene.patch", session: "s_fake", args: { ops: [], requestKey: "host-call-extra" }, extra: true }
      const extra = await invoke("psychoengine_call", extraArgs)
      expect(extra.ok, "extra top-level call argument refused").toBe(false)
      if (!extra.ok) expect(extra.message).toMatch(/unexpected call argument/)
      expectedCalls.push({
        tool: "call",
        operation: "scene.patch",
        session: "s_fake",
        arguments: extraArgs,
        error: "unexpected call argument",
        isError: true,
        revision: "r_1",
      })
      expectTrace("call extra top-level argument")
      expect(rawState(stateDir)).toBe(rawAfterWrite)
      expect(treeState(projectRoot)).toEqual({})

      const beforeProjectState = structuredClone(syntheticState(stateDir))
      const beforeProjectTree = treeState(projectRoot)
      const expectedProjectTarget = join(projectRoot, "host-created")
      const projectArgs = { session: "s_fake", requestKey: "host-project-create", path: "host-created" }
      const project = await invoke("psychoengine_project_create", projectArgs)
      expect(project.ok, project.ok ? "" : project.message).toBe(true)
      if (project.ok) {
        expect(project.output).toEqual({
          ok: true,
          operation: "project.create",
          revision: "r_1",
          requestKey: "host-project-create",
          project: expectedProjectTarget,
        })
      }
      expectedCalls.push({
        tool: "project_create",
        operation: "project.create",
        session: "s_fake",
        arguments: projectArgs,
        isError: false,
        revision: "r_1",
      })
      expectedEffects.push({
        tool: "project_create",
        operation: "project.create",
        class: "write",
        requestKey: "host-project-create",
        path: expectedProjectTarget,
        revision: "r_1",
      })
      expectTrace("direct project create")
      expect(syntheticState(stateDir)).toEqual(expectedStateAfter(beforeProjectState, "project.create"))
      expect(treeState(projectRoot)).toEqual(expectedPathTree(beforeProjectTree, "project.create", projectRoot, expectedProjectTarget))
      const rawAfterProject = rawState(stateDir)

      const escapedArgs = { session: "s_fake", requestKey: "host-project-escape", path: "../escape" }
      const escaped = await invoke("psychoengine_project_create", escapedArgs)
      expect(escaped.ok, "escaped path refused").toBe(false)
      if (!escaped.ok) expect(escaped.message).toMatch(/path_outside_root/)
      expectedCalls.push({
        tool: "project_create",
        operation: "project.create",
        session: "s_fake",
        arguments: escapedArgs,
        isError: true,
        code: "path_outside_root",
        revision: "r_1",
      })
      expectTrace("direct escaped project create")
      expect(rawState(stateDir)).toBe(rawAfterProject)
      expect(treeState(projectRoot)).toEqual(expectedPathTree(beforeProjectTree, "project.create", projectRoot, expectedProjectTarget))
      expect(existsSync(join(directory, "escape"))).toBe(false)

      const beforeLoadState = structuredClone(syntheticState(stateDir))
      const beforeLoadTree = treeState(projectRoot)
      const loadArgs = { session: "s_fake", domains: ["scene"], requestKey: "host-toolset-load" }
      const load = await invoke("psychoengine_toolset_load", loadArgs)
      expect(load.ok, load.ok ? "" : load.message).toBe(true)
      if (load.ok) expect(load.output).toEqual({ session: "s_fake", loaded: ["scene"], requestKey: "host-toolset-load", added: ["scene"], removed: [] })
      expectedCalls.push({
        tool: "toolset_load",
        operation: "toolset.load",
        session: "s_fake",
        arguments: loadArgs,
        isError: false,
        revision: "r_1",
      })
      expectedEffects.push({ tool: "toolset_load", operation: "toolset.load", class: "write", requestKey: "host-toolset-load", revision: "r_1" })
      expectTrace("direct toolset load")
      const expectedAfterLoad = expectedStateAfter(beforeLoadState, "toolset.load")
      expect(syntheticState(stateDir)).toEqual(expectedAfterLoad)
      expect(treeState(projectRoot)).toEqual(beforeLoadTree)

      const beforeUnloadState = structuredClone(syntheticState(stateDir))
      const unloadArgs = { session: "s_fake", domains: ["scene"], requestKey: "host-toolset-unload" }
      const unload = await invoke("psychoengine_toolset_unload", unloadArgs)
      expect(unload.ok, unload.ok ? "" : unload.message).toBe(true)
      if (unload.ok) expect(unload.output).toEqual({ session: "s_fake", loaded: [], requestKey: "host-toolset-unload", added: [], removed: ["scene"] })
      expectedCalls.push({
        tool: "toolset_unload",
        operation: "toolset.unload",
        session: "s_fake",
        arguments: unloadArgs,
        isError: false,
        revision: "r_1",
      })
      expectedEffects.push({ tool: "toolset_unload", operation: "toolset.unload", class: "write", requestKey: "host-toolset-unload", revision: "r_1" })
      expectTrace("direct toolset unload")
      expect(syntheticState(stateDir)).toEqual(expectedStateAfter(beforeUnloadState, "toolset.unload"))
      expect(treeState(projectRoot)).toEqual(beforeLoadTree)
      expect(syntheticState(stateDir).toolset.grants).toEqual(["acquire", "commit", "execute", "native", "read", "stage"])
    } finally {
      await host.close()
    }
  })

  test("proves explicit scoped permission decline, approved once with no prior dispatch, replay and restricted refusal through the real host gate", async () => {
    const directory = join(work, "asks")
    const stateDir = join(directory, "state")
    const projectRoot = join(directory, "project")
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(projectRoot, { recursive: true })
    const callsFile = join(stateDir, "fake-calls.jsonl")
    const effectsFile = join(stateDir, "fake-effects.jsonl")
    const launchesFile = join(stateDir, "fake-launches.jsonl")
    const expectedCalls: Record<string, unknown>[] = []
    const expectedEffects: Record<string, unknown>[] = []
    const expectedLaunches: ParentLaunchRecord[] = [
      { action: "version", command: [fakePe, "version"] },
      {
        action: "mcp",
        command: [join(packageDir, "bin", "mcp.mjs"), fakePe, "mcp", "--session", "s_fake", "--direct", "--root", projectRoot],
      },
    ]
    const restoreSpawn = traceParentLaunches(launchesFile)
    let cleanupHost: Host | undefined
    try {
      const host = await startPackedFixtureHost(stateDir, projectRoot)
      cleanupHost = host
      const expectTrace = (label: string) => {
        expect(jsonLines(callsFile), `${label} ordered call trace`).toEqual(expectedCalls)
        expect(jsonLines(effectsFile), `${label} ordered effect trace`).toEqual(expectedEffects)
        expect(jsonLines(launchesFile), `${label} ordered parent launch trace`).toEqual(expectedLaunches)
      }
      const expectUntouched = (label: string) => {
        expectTrace(label)
        expect(rawState(stateDir), `${label} raw state`).toBeNull()
        expect(treeState(projectRoot), `${label} tree`).toEqual({})
      }
      expectTrace("host started before report ask")
      const reportAsk = await host.client.sessions.create({
        agent: "build",
        location: host.location,
        permissions: [...OPEN, { action: "psychoengine.report", resource: "*", effect: "ask" }],
      })
      let reportChecks = 0
      const rejectReport = answerPermissions(host, reportAsk.id, "psychoengine.report", ["default:*"], "reject", () => {
        reportChecks += 1
        expectUntouched("declined report pending")
      })
      let deniedReport: RpcAnswer
      try {
        deniedReport = await rpc(host, reportAsk.id, "report", {})
      } finally {
        await rejectReport.stop()
      }
      expect(deniedReport.ok, "declined report ask").toBe(false)
      if (!deniedReport.ok) expect(deniedReport.code).toBe("PERMISSION_DENIED")
      expect(rejectReport.replied(), "declined report prompt count").toBe(1)
      expect(reportChecks).toBe(1)
      expect(rejectReport.requests()).toHaveLength(1)
      expect(typeof rejectReport.requests()[0]?.id).toBe("string")
      expect(rejectReport.requests()[0]?.action).toBe("psychoengine.report")
      expect(rejectReport.requests()[0]?.resources).toEqual(["default:*"])
      expect(rejectReport.decisions()).toEqual(["reject"])
      expectUntouched("declined report after")

      const approveReport = answerPermissions(host, reportAsk.id, "psychoengine.report", ["default:*"], "once", () => {
        reportChecks += 1
        expectUntouched("approved report pending")
      })
      let approvedReport: RpcAnswer
      try {
        approvedReport = await rpc(host, reportAsk.id, "report", {})
      } finally {
        await approveReport.stop()
      }
      expect(approvedReport.ok, "approved report ask").toBe(true)
      if (approvedReport.ok) expect(approvedReport.output).toEqual(expectedReport(projectRoot))
      expect(approveReport.replied(), "approved report prompt count").toBe(1)
      expect(reportChecks).toBe(2)
      expect(typeof approveReport.requests()[0]?.id).toBe("string")
      expect(approveReport.requests()[0]?.action).toBe("psychoengine.report")
      expect(approveReport.requests()[0]?.resources).toEqual(["default:*"])
      expect(approveReport.decisions()).toEqual(["once"])
      expectedLaunches.push(
        { action: "doctor", command: [fakePe, "doctor"] },
        { action: "browser.status", command: [fakePe, "browser", "status"] },
        { action: "webgpu", command: [fakePe, "--input-type=module", "--eval", "<webgpu-probe>"] },
      )
      expectUntouched("approved report")
      await assertNoModelStarted(host, reportAsk.id)

      const askRules = [
        ...OPEN,
        { action: "psychoengine_scene_patch", resource: "*", effect: "ask" as const },
        { action: "psychoengine_call", resource: "*", effect: "ask" as const },
        { action: "psychoengine_fab_import", resource: "*", effect: "deny" as const },
      ]
      const askSession = await host.client.sessions.create({ agent: "build", location: host.location, permissions: askRules })
      await assertNoModelStarted(host, askSession.id)
      const invoke = await toolInvoker(host, askSession.id)
      const args = { session: "s_fake", requestKey: "host-ask-patch" }

      let checks = 0
      const rejectPatch = answerPermissions(host, askSession.id, "psychoengine_scene_patch", ["*"], "reject", () => {
        checks += 1
        expectUntouched("declined mutation pending")
      })
      let deniedPatch: ToolAnswer
      try {
        deniedPatch = await invoke("psychoengine_scene_patch", args)
      } finally {
        await rejectPatch.stop()
      }
      expect(deniedPatch.ok, "declined mutation ask").toBe(false)
      if (!deniedPatch.ok) expect(deniedPatch.message).toMatch(/PERMISSION_DENIED|denied|permission/i)
      expect(rejectPatch.replied(), "declined mutation prompt count").toBe(1)
      expect(checks).toBe(1)
      expect(typeof rejectPatch.requests()[0]?.id).toBe("string")
      expect(rejectPatch.requests()[0]?.action).toBe("psychoengine_scene_patch")
      expect(rejectPatch.requests()[0]?.resources).toEqual(["*"])
      expect(rejectPatch.decisions()).toEqual(["reject"])
      expectUntouched("declined mutation after")

      const beforeApprovedPatch = structuredClone(syntheticState(stateDir))
      const approvePatch = answerPermissions(host, askSession.id, "psychoengine_scene_patch", ["*"], "once", () => {
        checks += 1
        expectUntouched("approved mutation pending")
      })
      let approvedPatch: ToolAnswer
      try {
        approvedPatch = await invoke("psychoengine_scene_patch", args)
      } finally {
        await approvePatch.stop()
      }
      expect(approvedPatch.ok, approvedPatch.ok ? "" : approvedPatch.message).toBe(true)
      if (approvedPatch.ok) expect(approvedPatch.output).toEqual({ ok: true, operation: "scene.patch", revision: "r_1", requestKey: "host-ask-patch" })
      expect(approvePatch.replied(), "approved mutation prompt count").toBe(1)
      expect(checks).toBe(2)
      expect(typeof approvePatch.requests()[0]?.id).toBe("string")
      expect(approvePatch.requests()[0]?.action).toBe("psychoengine_scene_patch")
      expect(approvePatch.requests()[0]?.resources).toEqual(["*"])
      expect(approvePatch.decisions()).toEqual(["once"])
      expectedCalls.push({
        tool: "scene_patch",
        operation: "scene.patch",
        session: "s_fake",
        arguments: args,
        isError: false,
        revision: "r_0",
      })
      expectedEffects.push({ tool: "scene_patch", operation: "scene.patch", class: "write", requestKey: "host-ask-patch", revision: "r_1" })
      expectTrace("approved mutation after")
      const expectedAfterPatch = expectedStateAfter(beforeApprovedPatch, "scene.patch")
      expect(syntheticState(stateDir)).toEqual(expectedAfterPatch)
      const rawAfterPatch = rawState(stateDir)
      expect(treeState(projectRoot)).toEqual({})

      const rejectReplay = answerPermissions(host, askSession.id, "psychoengine_scene_patch", ["*"], "reject", () => {
        checks += 1
        expectTrace("rejected replay pending")
        expect(rawState(stateDir)).toBe(rawAfterPatch)
        expect(treeState(projectRoot)).toEqual({})
      })
      let deniedReplay: ToolAnswer
      try {
        deniedReplay = await invoke("psychoengine_scene_patch", args)
      } finally {
        await rejectReplay.stop()
      }
      expect(deniedReplay.ok, "rejected replay").toBe(false)
      expect(rejectReplay.replied()).toBe(1)
      expect(checks).toBe(3)
      expect(typeof rejectReplay.requests()[0]?.id).toBe("string")
      expect(rejectReplay.requests()[0]?.action).toBe("psychoengine_scene_patch")
      expect(rejectReplay.requests()[0]?.resources).toEqual(["*"])
      expect(rejectReplay.decisions()).toEqual(["reject"])
      expectTrace("rejected replay after")
      expect(rawState(stateDir)).toBe(rawAfterPatch)

      const approveReplay = answerPermissions(host, askSession.id, "psychoengine_scene_patch", ["*"], "once", () => {
        checks += 1
        expectTrace("approved replay pending")
        expect(rawState(stateDir)).toBe(rawAfterPatch)
      })
      let replay: ToolAnswer
      try {
        replay = await invoke("psychoengine_scene_patch", args)
      } finally {
        await approveReplay.stop()
      }
      expect(replay.ok, "approved replay").toBe(true)
      if (replay.ok && approvedPatch.ok) expect(replay.output).toEqual(approvedPatch.output)
      expect(approveReplay.replied()).toBe(1)
      expect(checks).toBe(4)
      expect(typeof approveReplay.requests()[0]?.id).toBe("string")
      expect(approveReplay.requests()[0]?.action).toBe("psychoengine_scene_patch")
      expect(approveReplay.requests()[0]?.resources).toEqual(["*"])
      expect(approveReplay.decisions()).toEqual(["once"])
      expectedCalls.push({
        tool: "scene_patch",
        operation: "scene.patch",
        session: "s_fake",
        arguments: args,
        isError: false,
        revision: "r_1",
      })
      expectTrace("approved replay after")
      expect(rawState(stateDir), "replay leaves raw state unchanged").toBe(rawAfterPatch)
      expect(syntheticState(stateDir)).toEqual(expectedAfterPatch)

      const dispatchArgs = { name: "scene.patch", session: "s_fake", args: { ops: [], requestKey: "host-dispatch-ask" } }
      const rejectDispatch = answerPermissions(host, askSession.id, "psychoengine_call", ["*"], "reject", () => {
        checks += 1
        expectTrace("declined dispatcher pending")
        expect(rawState(stateDir)).toBe(rawAfterPatch)
        expect(treeState(projectRoot)).toEqual({})
      })
      let deniedDispatch: ToolAnswer
      try {
        deniedDispatch = await invoke("psychoengine_call", dispatchArgs)
      } finally {
        await rejectDispatch.stop()
      }
      expect(deniedDispatch.ok, "declined raw dispatcher ask").toBe(false)
      if (!deniedDispatch.ok) expect(deniedDispatch.message).toMatch(/PERMISSION_DENIED|denied|permission/i)
      expect(rejectDispatch.replied()).toBe(1)
      expect(checks).toBe(5)
      expect(typeof rejectDispatch.requests()[0]?.id).toBe("string")
      expect(rejectDispatch.requests()[0]?.action).toBe("psychoengine_call")
      expect(rejectDispatch.requests()[0]?.resources).toEqual(["*"])
      expect(rejectDispatch.decisions()).toEqual(["reject"])
      expectTrace("declined dispatcher after")
      expect(rawState(stateDir)).toBe(rawAfterPatch)
      expect(treeState(projectRoot)).toEqual({})

      const beforeDispatchApproval = structuredClone(syntheticState(stateDir))
      const approveDispatch = answerPermissions(host, askSession.id, "psychoengine_call", ["*"], "once", () => {
        checks += 1
        expectTrace("approved dispatcher pending")
        expect(rawState(stateDir)).toBe(rawAfterPatch)
        expect(treeState(projectRoot)).toEqual({})
      })
      let approvedDispatch: ToolAnswer
      try {
        approvedDispatch = await invoke("psychoengine_call", dispatchArgs)
      } finally {
        await approveDispatch.stop()
      }
      expect(approvedDispatch.ok, approvedDispatch.ok ? "" : approvedDispatch.message).toBe(true)
      if (approvedDispatch.ok) {
        expect(approvedDispatch.output).toEqual({
          ok: true,
          operation: "scene.patch",
          revision: "r_2",
          requestKey: "host-dispatch-ask",
        })
      }
      expect(approveDispatch.replied()).toBe(1)
      expect(checks).toBe(6)
      expect(typeof approveDispatch.requests()[0]?.id).toBe("string")
      expect(approveDispatch.requests()[0]?.action).toBe("psychoengine_call")
      expect(approveDispatch.requests()[0]?.resources).toEqual(["*"])
      expect(approveDispatch.decisions()).toEqual(["once"])
      expectedCalls.push({
        tool: "call",
        operation: "scene.patch",
        session: "s_fake",
        arguments: dispatchArgs,
        isError: false,
        revision: "r_1",
      })
      expectedEffects.push({ tool: "call", operation: "scene.patch", class: "write", requestKey: "host-dispatch-ask", revision: "r_2" })
      expectTrace("approved dispatcher after")
      expect(jsonLines(callsFile).at(-1)?.revision, "dispatcher attempt revision precedes the effect").toBe("r_1")
      expect(jsonLines(effectsFile).at(-1)?.revision, "dispatcher effect revision follows the write").toBe("r_2")
      expect(syntheticState(stateDir)).toEqual(expectedStateAfter(beforeDispatchApproval, "scene.patch"))
      const rawAfterDispatch = rawState(stateDir)
      expect(treeState(projectRoot)).toEqual({})

      const deniedRestricted = await invoke("psychoengine_fab_import", { session: "s_fake", requestKey: "host-fab-import" })
      expect(deniedRestricted.ok, "denied restricted route").toBe(false)
      if (!deniedRestricted.ok) expect(deniedRestricted.message).toMatch(/PERMISSION_DENIED|denied|permission/i)
      expectTrace("denied restricted route")
      expect(rawState(stateDir)).toBe(rawAfterDispatch)
      expect(treeState(projectRoot)).toEqual({})
      expect(await host.client.permission.list({ sessionID: askSession.id })).toEqual([])
      await assertNoModelStarted(host, askSession.id)

      const agents = (await host.probe().agent.list()) as unknown as { readonly data: readonly { readonly permissions: unknown }[] }
      for (const agent of agents.data) {
        if (evaluate(agent.permissions as never, "*", "*") === "deny") continue
        expect(evaluate(agent.permissions as never, "psychoengine_scene_patch", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_fab_import", "*")).toBe("allow")
      }

      await host.close()
      cleanupHost = undefined
      expect(jsonLines(launchesFile), "host disposal launches no subprocess").toEqual(expectedLaunches)
    } finally {
      if (cleanupHost !== undefined) await cleanupHost.close()
      restoreSpawn()
    }
  })
})
