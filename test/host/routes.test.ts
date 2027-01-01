import "./isolate.js"
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"
import { basename, dirname, isAbsolute, join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { evaluate } from "@we-the-rebel-alliance/plugin-contract/access"
import { agentBlocked, type Agents } from "./agents.js"
import { startHost } from "./harness.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const work = realpathSync(mkdtempSync(join(repo, "test", ".routes-")))
const fakePe = join(repo, "test", "fixtures", "fake-pe.mjs")
const previewAsset = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="#3454bc"/></svg>\n'
const sourceVersion = (JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { version: string }).version

interface RouteExpectation {
  readonly class: "read" | "write" | "export" | "delete" | "send" | "share" | "admin"
  readonly kind: "plugin" | "dispatcher" | "operation"
  readonly operation: string | null
  readonly operations: readonly string[]
  readonly domain: string | null
  readonly boundary: "positive-invalid" | "dispatcher" | "stateful-invalid-denied" | "restricted-denied" | "restricted-invalid"
  readonly shape: string
  readonly invalidRoute: "rpc" | "dispatcher" | "direct" | "direct-keyless" | "dispatcher-only" | "permission" | "direct-session"
  readonly restricted?: string
}

interface InstalledPackage {
  readonly version: string
  readonly capabilities: {
    readonly methods: Record<string, { readonly class: string; readonly operations?: readonly string[] }>
  }
}

const expectations = JSON.parse(readFileSync(join(repo, "test", "fixtures", "route-expectations.json"), "utf8")) as {
  readonly methods: Record<string, RouteExpectation>
}
const methods = Object.entries(expectations.methods)
const expectedToolIds = methods
  .map(([name]) => `psychoengine_${name.startsWith("mcp:") ? name.slice(4) : name}`)
  .sort()
const fixedReadOperations = new Set(["guide", "search", "describe", "session.list", "session.attach"])
const toolsetOperations = new Set(["toolset.load", "toolset.unload"])
const pathOperations = new Set(["project.create", "export.web", "render.export", "render.capture"])
let packageDir = ""
let installedPackage: InstalledPackage

function actionOf(method: string): string {
  return `psychoengine_${method.startsWith("mcp:") ? method.slice(4) : method}`
}

function jsonLines(file: string): Record<string, unknown>[] {
  if (!existsSync(file)) return []
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>)
}

function treeState(root: string): Record<string, string> {
  const found: Record<string, string> = {}
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const full = join(directory, entry.name)
      const rel = relative(root, full).split(sep).join("/")
      if (entry.isDirectory()) {
        found[`dir:${rel}`] = ""
        visit(full)
      } else if (entry.isFile()) {
        const bytes = readFileSync(full)
        found[`file:${rel}`] = `${bytes.length}:${createHash("sha256").update(bytes).digest("hex")}`
      } else {
        found[`other:${rel}`] = ""
      }
    }
  }
  if (existsSync(root)) visit(root)
  return found
}

const syntheticStateFile = (stateDir: string) => join(stateDir, "fake-state.json")
const rawState = (stateDir: string): string | null => {
  const file = syntheticStateFile(stateDir)
  return existsSync(file) ? readFileSync(file, "utf8") : null
}
interface SyntheticState {
  readonly revision: string
  readonly operations: Record<string, number>
  readonly toolset: { readonly loaded: string[]; readonly grants: string[] }
}

function syntheticState(stateDir: string): SyntheticState {
  const raw = rawState(stateDir)
  if (raw === null) return { revision: "r_0", operations: {}, toolset: { loaded: [], grants: ["acquire", "commit", "execute", "native", "read", "stage"] } }
  return JSON.parse(raw) as SyntheticState
}

function expectedStateAfter(before: SyntheticState, operation: string): SyntheticState {
  const operations = { ...before.operations }
  operations[operation] = (operations[operation] ?? 0) + 1
  let revision = before.revision
  if (operation === "scene.patch" || operation === "tx.commit") {
    const match = /^r_(\d+)$/.exec(before.revision)
    if (match === null) throw new Error(`unexpected synthetic revision ${before.revision}`)
    revision = `r_${Number(match[1]) + 1}`
  }
  let loaded = [...before.toolset.loaded].sort()
  if (operation === "toolset.load") loaded = [...new Set([...loaded, "scene"])].sort()
  if (operation === "toolset.unload") loaded = loaded.filter((entry) => entry !== "scene").sort()
  return { revision, operations, toolset: { loaded, grants: [...before.toolset.grants].sort() } }
}

function expectedPathTree(
  before: Record<string, string>,
  operation: string,
  projectRoot: string,
  target: string,
): Record<string, string> {
  const expected = { ...before }
  const relativeTarget = relative(projectRoot, target).split(sep).join("/")
  const parts = relativeTarget.split("/")
  const directories: string[] = []
  for (let position = 0; position < parts.length - 1; position += 1) {
    directories.push(parts.slice(0, position + 1).join("/"))
  }
  if (operation === "project.create") directories.push(relativeTarget)
  for (const directory of directories) expected[`dir:${directory}`] = ""
  if (operation !== "project.create") {
    const bytes = Buffer.from(previewAsset)
    expected[`file:${relativeTarget}`] = `${bytes.length}:${createHash("sha256").update(bytes).digest("hex")}`
  }
  return expected
}

function positiveArgs(operation: string, index: number, requestKey: string): Record<string, unknown> {
  if (operation === "project.create") return { session: "s_fake", requestKey, path: `route-created/${index}` }
  if (operation === "export.web") return { session: "s_fake", requestKey, output: `route-export/${index}/index.html` }
  if (operation === "render.export") return { session: "s_fake", requestKey, output: `route-render-export/${index}/still.svg` }
  if (operation === "render.capture") return { session: "s_fake", requestKey, output: `route-capture/${index}/still.svg` }
  if (toolsetOperations.has(operation)) return { session: "s_fake", domains: ["scene"], requestKey }
  return { session: "s_fake", requestKey }
}

function pathTarget(operation: string, index: number, projectRoot: string): string {
  if (operation === "project.create") return join(projectRoot, "route-created", String(index))
  if (operation === "export.web") return join(projectRoot, "route-export", String(index), "index.html")
  if (operation === "render.export") return join(projectRoot, "route-render-export", String(index), "still.svg")
  return join(projectRoot, "route-capture", String(index), "still.svg")
}

function escapeArgs(operation: string, requestKey: string): Record<string, unknown> {
  if (operation === "project.create") return { session: "s_fake", requestKey, path: "../route-escape-created" }
  if (operation === "export.web") return { session: "s_fake", requestKey, output: "../route-escape-web/index.html" }
  if (operation === "render.export") return { session: "s_fake", requestKey, output: "../route-escape-export/still.svg" }
  return { session: "s_fake", requestKey, output: "../route-escape-capture/still.svg" }
}

function verifyPathEffect(operation: string, index: number, projectRoot: string, output: Record<string, unknown>) {
  const target = pathTarget(operation, index, projectRoot)
  const root = realpathSync(projectRoot)
  const actual = realpathSync(target)
  const inside = relative(root, actual)
  expect(inside !== "" && !inside.startsWith("..") && !isAbsolute(inside), `${operation} output confined`).toBe(true)
  expect(actual, `${operation} target`).toBe(target)
  if (operation === "project.create") {
    expect(statSync(actual).isDirectory(), `${operation} directory`).toBe(true)
    expect(readdirSync(actual), `${operation} empty directory`).toEqual([])
    expect(output.project, `${operation} output path`).toBe(target)
  } else {
    expect(statSync(actual).isFile(), `${operation} file`).toBe(true)
    expect(readFileSync(actual, "utf8"), `${operation} file contents`).toBe(previewAsset)
    expect(readdirSync(dirname(actual)), `${operation} parent entries`).toEqual([basename(actual)])
    expect(output.outputPath, `${operation} output path`).toBe(target)
  }
}

function verifyReadShape(output: Record<string, unknown>, expectation: RouteExpectation, operation: string, revision: string) {
  if (expectation.shape === "operation") {
    expect(output).toMatchObject({ ok: true, operation, revision })
    return
  }
  if (expectation.shape === "scene.query") {
    expect(output).toMatchObject({ total: 1, revision })
    expect(Array.isArray(output.rows), "scene.query rows").toBe(true)
    return
  }
  if (expectation.shape === "project.validate") {
    expect(output).toMatchObject({ verdict: "pass", issues: [], revision })
    return
  }
  if (expectation.shape === "toolset.list") {
    expect(output).toMatchObject({ session: "s_fake", generic: "call" })
    for (const key of ["domains", "loaded", "grants", "compact"]) {
      expect(Array.isArray(output[key]), `toolset.list ${key}`).toBe(true)
    }
    expect(output.grants).toEqual(expect.arrayContaining(["read", "stage", "commit", "execute", "acquire", "native"]))
    return
  }
  if (expectation.shape === "scene.plan") {
    expect(output).toMatchObject({ ok: true, operation, preview: true, revision, effects: 0 })
    expect(Array.isArray(output.ops), "scene.plan ops").toBe(true)
    return
  }
  if (expectation.shape === "film.preflight") {
    expect(output).toMatchObject({ ok: true, operation, revision, ready: true, preview: false })
    return
  }
  throw new Error(`unexpected read shape ${expectation.shape} for ${operation}`)
}

async function fastInvoker(host: Awaited<ReturnType<typeof startHost>>) {
  const session = await host.client.sessions.create({ agent: "build", location: host.location })
  const context = {
    sessionID: session.id,
    agent: "build",
    messageID: session.id,
    id: session.id,
    progress: async () => undefined,
    signal: new AbortController().signal,
    tool: {
      call: async () => {
        throw new Error("unexpected nested tool call")
      },
    },
  }
  const listed = new Map((await host.probe().tool.list()).map((tool) => [tool.id, tool]))
  return {
    async invoke(id: string, input: Record<string, unknown>) {
      const tool = listed.get(id)
      expect(tool, id).toBeDefined()
      try {
        const result = (await tool!.execute(input, context as never)) as { output?: unknown; content?: { text?: string }[] }
        return { ok: true as const, output: result?.output }
      } catch (error) {
        return { ok: false as const, message: error instanceof Error ? error.message : String(error) }
      }
    },
    tools: listed,
  }
}

function expectGuardedAgents(agents: Agents, expected: (method: string, expectation: RouteExpectation) => "allow" | "ask" | "deny") {
  expect(agents.data.length).toBeGreaterThan(0)
  let guarded = 0
  for (const agent of agents.data) {
    const blocked = agentBlocked(agent)
    if (!blocked) guarded += 1
    for (const [method, expectation] of methods) {
      const action = actionOf(method)
      expect(
        evaluate(agent.permissions as never, action, "*"),
        `${agent.id} ${action}`,
      ).toBe(blocked ? "deny" : expected(method, expectation))
    }
  }
  expect(guarded, "at least one guarded agent").toBeGreaterThan(0)
}

beforeAll(() => {
  chmodSync(fakePe, 0o755)
  chmodSync(join(repo, "bin", "mcp.mjs"), 0o755)
  if (!existsSync(join(repo, "dist", "index.js"))) execFileSync(process.execPath, [join(repo, "scripts", "build.mjs")], { cwd: repo })
  const out = execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", work], { cwd: repo, encoding: "utf8" })
  const tarball = join(work, out.trim().split("\n").at(-1)!)
  const clean = join(work, "clean")
  mkdirSync(clean, { recursive: true })
  writeFileSync(join(clean, "package.json"), JSON.stringify({ name: "route-coverage", private: true, version: "0.0.0" }))
  execFileSync("npm", ["install", "--ignore-scripts", "--offline", "--no-audit", "--no-fund", "--no-package-lock", tarball], {
    cwd: clean,
    encoding: "utf8",
    timeout: 60_000,
  })
  packageDir = join(clean, "node_modules", "@we-the-rebel-alliance", "psychoengine-plugin")
  installedPackage = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as InstalledPackage
})

afterAll(() => rmSync(work, { recursive: true, force: true }))

setDefaultTimeout(300_000)

describe("packed candidate route coverage", () => {
  test("all 320 reviewed method IDs expose the expected independent classes, mappings and guarded permission boundaries", async () => {
    expect(methods).toHaveLength(320)
    expect(new Set(methods.map(([, expectation]) => expectation.operation).filter((entry) => entry !== null)).size).toBe(317)
    expect(installedPackage.version).toBe(sourceVersion)
    expect(Object.keys(installedPackage.capabilities.methods).sort()).toEqual(Object.keys(expectations.methods).sort())
    for (const [method, expectation] of methods) {
      const installed = installedPackage.capabilities.methods[method]
      expect(installed, method).toBeDefined()
      expect(installed!.class, `${method} class`).toBe(expectation.class)
      expect([...(installed!.operations ?? [])].sort(), `${method} operations`).toEqual([...expectation.operations].sort())
    }
    expect(installedPackage.capabilities.methods["mcp:call"]?.operations).toHaveLength(317)
    expect(expectations.methods["mcp:fab_acquire"]?.class).toBe("share")
    expect(expectations.methods["mcp:network_listen"]?.class).toBe("share")
    expect(expectations.methods["mcp:plugin_package_publish"]?.class).toBe("share")
    expect(expectations.methods.status?.class).toBe("read")
    expect(expectations.methods.report?.class).toBe("read")
    expect(expectations.methods["mcp:call"]?.class).toBe("admin")
    expect(methods.filter(([, expectation]) => expectation.invalidRoute === "dispatcher-only")).toHaveLength(5)

    const allHost = await startHost({ packageDir, options: { tools: "*", session: "s_fake" }, toolCount: 320 })
    try {
      const listed = (await allHost.probe().tool.list())
        .filter((tool) => tool.options?.namespace === "psychoengine")
        .map((tool) => tool.id)
        .sort()
      expect(listed).toEqual(expectedToolIds)
      expectGuardedAgents((await allHost.probe().agent.list()) as unknown as Agents, () => "allow")
    } finally {
      await allHost.close()
    }

    const askHost = await startHost({ packageDir, options: { access: "ask-changes", session: "s_fake" }, toolCount: 10 })
    try {
      expectGuardedAgents((await askHost.probe().agent.list()) as unknown as Agents, (_method, expectation) =>
        expectation.class === "read" ? "allow" : "ask",
      )
    } finally {
      await askHost.close()
    }

    const readOnlyHost = await startHost({ packageDir, options: { access: "read-only", session: "s_fake" }, toolCount: 10 })
    try {
      expectGuardedAgents((await readOnlyHost.probe().agent.list()) as unknown as Agents, (_method, expectation) =>
        expectation.class === "read" ? "allow" : "deny",
      )
    } finally {
      await readOnlyHost.close()
    }
  })

  test("every safe route, invalid boundary and restricted route matches reviewed synthetic expectations without permissive state drift", async () => {
    const directory = join(work, "routes")
    const stateDir = join(directory, "state")
    const projectRoot = join(directory, "project")
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(projectRoot, { recursive: true })
    const effectsFile = join(stateDir, "fake-effects.jsonl")
    const callsFile = join(stateDir, "fake-calls.jsonl")
    const effects = () => jsonLines(effectsFile)
    const calls = () => jsonLines(callsFile)
    const revisionOf = () => {
      const entries = calls()
      return (entries.at(-1)?.revision as string | undefined) ?? "r_0"
    }
    const host = await startHost({
      packageDir,
      options: { tools: "*", session: "s_fake", stateDir, projectRoot },
      toolCount: 320,
    })
    let indexed = 0
    try {
      const { invoke } = await fastInvoker(host)
      for (const [method, expectation] of methods) {
        if (method === "status" || method === "report") {
          const beforeTree = treeState(projectRoot)
          const beforeCalls = calls().length
          const rpc = await host.call(method, {})
          expect(rpc.ok, method).toBe(true)
          if (rpc.ok) {
            if (method === "status") {
              expect(rpc.output).toMatchObject({ name: "psychoengine", version: installedPackage.version, accounts: [] })
            } else {
              expect(rpc.output).toMatchObject({ state: "connected", version: installedPackage.version })
            }
          }
          expect(treeState(projectRoot), method).toEqual(beforeTree)
          expect(calls(), method).toHaveLength(beforeCalls)
          const invalid = await host.call(method, { unexpected: true })
          expect(invalid.ok, `${method} invalid input`).toBe(false)
          expect(treeState(projectRoot), `${method} invalid state`).toEqual(beforeTree)
          expect(calls(), `${method} invalid calls`).toHaveLength(beforeCalls)
          continue
        }
        if (method === "mcp:call") {
          const beforeEffects = effects().length
          const beforeCalls = calls().length
          const beforeRevision = revisionOf()
          const beforeTree = treeState(projectRoot)
          const beforeState = rawState(stateDir)
          const accepted = await invoke("psychoengine_call", { name: "scene.query", session: "s_fake", args: {} })
          expect(accepted.ok, "call positive read").toBe(true)
          if (accepted.ok) {
            verifyReadShape(accepted.output as Record<string, unknown>, { ...expectation, shape: "scene.query" }, "scene.query", beforeRevision)
          }
          const readCalls = calls().slice(beforeCalls)
          expect(readCalls).toHaveLength(1)
          expect(readCalls[0]).toMatchObject({ tool: "call", operation: "scene.query" })
          expect(readCalls[0]?.isError).not.toBe(true)
          expect(effects()).toHaveLength(beforeEffects)
          expect(revisionOf()).toBe(beforeRevision)
          expect(treeState(projectRoot)).toEqual(beforeTree)
          expect(rawState(stateDir)).toBe(beforeState)

          const beforeWriteCalls = calls().length
          const beforeWriteState = syntheticState(stateDir)
          const beforeWriteTree = treeState(projectRoot)
          const acceptedWrite = await invoke("psychoengine_call", {
            name: "scene.patch",
            session: "s_fake",
            args: { ops: [], requestKey: "route-call-patch" },
          })
          expect(acceptedWrite.ok, "call positive write").toBe(true)
          const writeCalls = calls().slice(beforeWriteCalls)
          expect(writeCalls).toHaveLength(1)
          expect(writeCalls[0]).toMatchObject({ tool: "call", operation: "scene.patch" })
          expect(effects()).toHaveLength(beforeEffects + 1)
          expect(effects().at(-1)).toMatchObject({ tool: "call", operation: "scene.patch", requestKey: "route-call-patch" })
          const expectedWriteState = expectedStateAfter(beforeWriteState, "scene.patch")
          if (acceptedWrite.ok) {
            expect(acceptedWrite.output, "call positive write response").toMatchObject({
              ok: true,
              operation: "scene.patch",
              requestKey: "route-call-patch",
              revision: expectedWriteState.revision,
            })
          }
          expect(syntheticState(stateDir), "call dispatcher full synthetic state delta").toEqual(expectedWriteState)
          expect(revisionOf()).toBe(expectedWriteState.revision)
          expect(treeState(projectRoot), "call positive write leaves file tree unchanged").toEqual(beforeWriteTree)
          expect(revisionOf()).not.toBe(beforeRevision)

          const beforeInvalid = calls().length
          const beforeUnknownEffects = effects().length
          const beforeUnknownState = rawState(stateDir)
          const beforeUnknownTree = treeState(projectRoot)
          const unknown = await invoke("psychoengine_call", { name: "unknown.operation", session: "s_fake", args: {} })
          expect(unknown.ok, "unknown operation refused").toBe(false)
          if (!unknown.ok) expect(unknown.message).toContain("unknown_operation")
          const unknownCalls = calls().slice(beforeInvalid)
          expect(unknownCalls).toHaveLength(1)
          expect(unknownCalls[0]?.error).toContain("unknown_operation")
          expect(effects()).toHaveLength(beforeUnknownEffects)
          expect(rawState(stateDir)).toBe(beforeUnknownState)
          expect(treeState(projectRoot)).toEqual(beforeUnknownTree)

          const beforeKeyless = calls().length
          const beforeKeylessState = rawState(stateDir)
          const beforeKeylessTree = treeState(projectRoot)
          const keyless = await invoke("psychoengine_call", { name: "scene.patch", session: "s_fake", args: { ops: [] } })
          expect(keyless.ok, "keyless call refused").toBe(false)
          if (!keyless.ok) expect(keyless.message).toContain("request_key_required")
          const keylessCalls = calls().slice(beforeKeyless)
          expect(keylessCalls).toHaveLength(1)
          expect(keylessCalls[0]?.code).toBe("request_key_required")
          expect(effects()).toHaveLength(beforeEffects + 1)
          expect(rawState(stateDir)).toBe(beforeKeylessState)
          expect(treeState(projectRoot)).toEqual(beforeKeylessTree)
          continue
        }
        const expectationIsOperation = expectation.kind === "operation"
        expect(expectationIsOperation, method).toBe(true)
        expect(typeof expectation.operation, method).toBe("string")
        const operation = expectation.operation!
        const toolName = method.slice("mcp:".length)
        const toolId = `psychoengine_${toolName}`
        indexed += 1

        if (expectation.boundary === "positive-invalid") {
          const beforeEffects = effects().length
          const beforeCalls = calls().length
          const beforeRevision = revisionOf()
          const beforeTree = treeState(projectRoot)
          const beforeState = rawState(stateDir)
          const positive = await invoke(toolId, { session: "s_fake" })
          expect(positive.ok, `${method} positive read: ${positive.ok ? "" : positive.message}`).toBe(true)
          if (positive.ok) {
            const output = positive.output as Record<string, unknown>
            expect(output?.isError, method).not.toBe(true)
            verifyReadShape(output, expectation, operation, beforeRevision)
          }
          const readCalls = calls().slice(beforeCalls)
          expect(readCalls, method).toHaveLength(1)
          expect(readCalls[0], method).toMatchObject({ tool: toolName, operation })
          expect(readCalls[0]?.isError, method).not.toBe(true)
          expect(readCalls[0]?.error, method).toBeUndefined()
          expect(effects(), method).toHaveLength(beforeEffects)
          expect(revisionOf(), method).toBe(beforeRevision)
          expect(treeState(projectRoot), method).toEqual(beforeTree)
          expect(rawState(stateDir), method).toBe(beforeState)

          const invalidBefore = calls().length
          const invalidState = rawState(stateDir)
          const invalidTree = treeState(projectRoot)
          if (expectation.invalidRoute === "direct") {
            expect(fixedReadOperations.has(operation), method).toBe(false)
            const invalid = await invoke(toolId, {})
            expect(invalid.ok, `${method} invalid session`).toBe(false)
            if (!invalid.ok) expect(invalid.message, method).toMatch(/different session/i)
          } else if (expectation.invalidRoute === "dispatcher-only") {
            expect(fixedReadOperations.has(operation), method).toBe(true)
            const invalid = await invoke("psychoengine_call", { name: operation, session: "s_fake", args: null })
            expect(invalid.ok, `${method} invalid dispatcher arguments`).toBe(false)
          } else {
            throw new Error(`unexpected read invalid route ${expectation.invalidRoute} for ${method}`)
          }
          const invalidCalls = calls().slice(invalidBefore)
          expect(invalidCalls, method).toHaveLength(1)
          expect(invalidCalls[0]?.operation, method).toBe(operation)
          if (expectation.invalidRoute === "dispatcher-only") expect(invalidCalls[0]?.tool, method).toBe("call")
          expect(invalidCalls[0]?.error, method).toBeDefined()
          expect(effects(), method).toHaveLength(beforeEffects)
          expect(revisionOf(), method).toBe(beforeRevision)
          expect(treeState(projectRoot), method).toEqual(invalidTree)
          expect(rawState(stateDir), method).toBe(invalidState)
        } else if (expectation.boundary === "stateful-invalid-denied") {
          const beforeEffects = effects().length
          const beforeCalls = calls().length
          const beforeRevision = revisionOf()
          const beforeTree = treeState(projectRoot)
          const beforeState = syntheticState(stateDir)
          const requestKey = `route-pos-${indexed}`
          const args = positiveArgs(operation, indexed, requestKey)
          const positive = await invoke(toolId, args)
          expect(positive.ok, `${method} positive synthetic: ${positive.ok ? "" : positive.message}`).toBe(true)
          let positiveOutput: Record<string, unknown> = {}
          if (positive.ok) {
            positiveOutput = positive.output as Record<string, unknown>
            expect(positiveOutput?.isError, method).not.toBe(true)
          }
          const statefulCalls = calls().slice(beforeCalls)
          expect(statefulCalls, method).toHaveLength(1)
          expect(statefulCalls[0], method).toMatchObject({ tool: toolName, operation })
          expect(statefulCalls[0]?.isError, method).not.toBe(true)
          expect(statefulCalls[0]?.error, method).toBeUndefined()
          expect(effects(), method).toHaveLength(beforeEffects + 1)
          expect(effects().at(-1), method).toMatchObject({ tool: toolName, operation, requestKey })
          const afterState = syntheticState(stateDir)
          const expectedState = expectedStateAfter(beforeState, operation)
          expect(afterState, `${method} full synthetic state delta`).toEqual(expectedState)
          expect(revisionOf(), method).toBe(expectedState.revision)
          expect(afterState.toolset.grants, method).toEqual(["acquire", "commit", "execute", "native", "read", "stage"])
          if (toolsetOperations.has(operation)) {
            expect(revisionOf(), method).toBe(beforeRevision)
            expect(afterState.toolset.loaded, method).toEqual(expectedState.toolset.loaded)
            expect(positiveOutput, method).toMatchObject({
              session: "s_fake",
              requestKey,
              loaded: expectedState.toolset.loaded,
              added: operation === "toolset.load" ? ["scene"] : [],
              removed: operation === "toolset.unload" ? ["scene"] : [],
            })
          } else {
            if (operation === "scene.patch" || operation === "tx.commit") expect(revisionOf(), method).not.toBe(beforeRevision)
            else expect(revisionOf(), method).toBe(beforeRevision)
            expect(positiveOutput, `${method} positive response`).toMatchObject({
              ok: true,
              operation,
              requestKey,
              revision: expectedState.revision,
            })
          }
          if (pathOperations.has(operation)) {
            verifyPathEffect(operation, indexed, projectRoot, positiveOutput)
            expect(effects().at(-1)).toMatchObject({ path: pathTarget(operation, indexed, projectRoot) })
            expect(existsSync(pathTarget(operation, indexed, projectRoot)), method).toBe(true)
            const target = pathTarget(operation, indexed, projectRoot)
            expect(treeState(projectRoot), `${method} complete tree delta`).toEqual(
              expectedPathTree(beforeTree, operation, projectRoot, target),
            )
          } else {
            expect(treeState(projectRoot), method).toEqual(beforeTree)
          }

          const replayEffects = effects().length
          const replayState = rawState(stateDir)
          const replayTree = treeState(projectRoot)
          const replayCalls = calls().length
          const replay = await invoke(toolId, args)
          expect(replay.ok, `${method} replay`).toBe(true)
          if (replay.ok) expect(replay.output, `${method} replay response equality`).toEqual(positiveOutput)
          expect(calls().slice(replayCalls), method).toHaveLength(1)
          expect(effects(), method).toHaveLength(replayEffects)
          expect(rawState(stateDir), method).toBe(replayState)
          expect(treeState(projectRoot), method).toEqual(replayTree)

          if (pathOperations.has(operation)) {
            const conflictBefore = calls().length
            const conflictState = rawState(stateDir)
            const conflictTree = treeState(projectRoot)
            const conflict = await invoke(toolId, { ...args, conflictProbe: true })
            expect(conflict.ok, `${method} key conflict`).toBe(false)
            if (!conflict.ok) expect(conflict.message, method).toContain("request_key_conflict")
            expect(calls().slice(conflictBefore), method).toHaveLength(1)
            expect(effects(), method).toHaveLength(replayEffects)
            expect(rawState(stateDir), method).toBe(conflictState)
            expect(treeState(projectRoot), method).toEqual(conflictTree)
          }

          const invalidEffects = effects().length
          const invalidBefore = calls().length
          const invalidRevision = revisionOf()
          const invalidState = rawState(stateDir)
          const invalidTree = treeState(projectRoot)
          const keylessArgs: Record<string, unknown> = toolsetOperations.has(operation)
            ? { session: "s_fake", domains: ["scene"] }
            : pathOperations.has(operation)
              ? { ...positiveArgs(operation, 1000 + indexed, `unused-${indexed}`) }
              : { session: "s_fake" }
          delete keylessArgs.requestKey
          if (operation === "project.create") keylessArgs.path = `route-keyless-created/${indexed}`
          if (operation === "export.web") keylessArgs.output = `route-keyless-export/${indexed}/index.html`
          if (operation === "render.export") keylessArgs.output = `route-keyless-render-export/${indexed}/still.svg`
          if (operation === "render.capture") keylessArgs.output = `route-keyless-capture/${indexed}/still.svg`
          const keyless = await invoke(toolId, keylessArgs)
          expect(keyless.ok, `${method} keyless invalid`).toBe(false)
          const keylessCalls = calls().slice(invalidBefore)
          expect(keylessCalls, method).toHaveLength(1)
          expect(keylessCalls[0], method).toMatchObject({ tool: toolName, operation })
          expect(keylessCalls[0]?.code, method).toBe("request_key_required")
          expect(effects(), method).toHaveLength(invalidEffects)
          expect(revisionOf(), method).toBe(invalidRevision)
          expect(rawState(stateDir), method).toBe(invalidState)
          expect(treeState(projectRoot), method).toEqual(invalidTree)
        } else if (expectation.boundary === "restricted-invalid") {
          expect(expectation.invalidRoute, method).toBe("direct-session")
          const beforeEffects = effects().length
          const beforeCalls = calls().length
          const beforeRevision = revisionOf()
          const beforeState = rawState(stateDir)
          const beforeTree = treeState(projectRoot)
          const invalid = await invoke(toolId, {})
          expect(invalid.ok, `${method} restricted invalid`).toBe(false)
          if (!invalid.ok) expect(invalid.message, method).toMatch(/different session/i)
          const restrictedCalls = calls().slice(beforeCalls)
          expect(restrictedCalls, method).toHaveLength(1)
          expect(restrictedCalls[0], method).toMatchObject({ tool: toolName, operation })
          expect(restrictedCalls[0]?.error, method).toMatch(/different session/i)
          expect(effects(), method).toHaveLength(beforeEffects)
          expect(revisionOf(), method).toBe(beforeRevision)
          expect(rawState(stateDir), method).toBe(beforeState)
          expect(treeState(projectRoot), method).toEqual(beforeTree)
        } else {
          expect(expectation.boundary, method).toBe("restricted-denied")
          expect(expectation.invalidRoute, method).toBe("permission")
          expect(expectation.restricted, method).toBeTruthy()
        }
      }

      for (const operation of pathOperations) {
        const method = `mcp:${operation.replaceAll(".", "_")}`
        const toolName = method.slice("mcp:".length)
        const toolId = `psychoengine_${toolName}`
        const beforeEffects = effects().length
        const beforeCalls = calls().length
        const beforeState = rawState(stateDir)
        const beforeTree = treeState(projectRoot)
        const refused = await invoke(toolId, escapeArgs(operation, `route-escape-${operation}`))
        expect(refused.ok, `${method} escaped path refused`).toBe(false)
        if (!refused.ok) expect(refused.message, method).toMatch(/path_outside_root/i)
        const refusedCalls = calls().slice(beforeCalls)
        expect(refusedCalls, method).toHaveLength(1)
        expect(refusedCalls[0]?.code, method).toBe("path_outside_root")
        expect(effects(), method).toHaveLength(beforeEffects)
        expect(rawState(stateDir), method).toBe(beforeState)
        expect(treeState(projectRoot), method).toEqual(beforeTree)
        expect(existsSync(join(directory, "route-escape-created")), method).toBe(false)
        expect(existsSync(join(directory, "route-escape-web")), method).toBe(false)
        expect(existsSync(join(directory, "route-escape-export")), method).toBe(false)
        expect(existsSync(join(directory, "route-escape-capture")), method).toBe(false)
      }
    } finally {
      await host.close()
    }

    const readOnlyDirectory = join(work, "routes-readonly")
    const readOnlyState = join(readOnlyDirectory, "state")
    const readOnlyProject = join(readOnlyDirectory, "project")
    mkdirSync(readOnlyState, { recursive: true })
    mkdirSync(readOnlyProject, { recursive: true })
    const readOnlyEffects = join(readOnlyState, "fake-effects.jsonl")
    const readOnlyCalls = join(readOnlyState, "fake-calls.jsonl")
    const readOnlyHost = await startHost({
      packageDir,
      options: { access: "read-only", tools: "*", session: "s_fake", stateDir: readOnlyState, projectRoot: readOnlyProject },
      toolCount: 320,
    })
    try {
      const { invoke } = await fastInvoker(readOnlyHost)
      for (const [method, expectation] of methods) {
        if (expectation.class === "read") continue
        const action = actionOf(method)
        const beforeEffects = jsonLines(readOnlyEffects).length
        const beforeCalls = jsonLines(readOnlyCalls).length
        const beforeTree = treeState(readOnlyProject)
        const beforeState = rawState(readOnlyState)
        const refused = await invoke(action, { session: "s_fake", requestKey: `readonly-${action}` })
        expect(refused.ok, `${method} read-only guard`).toBe(false)
        if (!refused.ok) expect(refused.message, method).toMatch(/read-only|refus|deny|denied|permission/i)
        expect(jsonLines(readOnlyEffects), method).toHaveLength(beforeEffects)
        expect(jsonLines(readOnlyCalls), method).toHaveLength(beforeCalls)
        expect(treeState(readOnlyProject), method).toEqual(beforeTree)
        expect(rawState(readOnlyState), method).toBe(beforeState)
      }
    } finally {
      await readOnlyHost.close()
    }
  })

  test("unknown listed tools and unclassified operations are reported and refused under read-only access", async () => {
    const directory = join(work, "routes-unknown")
    const stateDir = join(directory, "state")
    const projectRoot = join(directory, "project")
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(projectRoot, { recursive: true })
    const host = await startHost({
      packageDir,
      options: { access: "read-only", tools: "*", session: "s_unknown", stateDir, projectRoot },
    })
    try {
      const listed = (await host.probe().tool.list()).filter((tool) => tool.options?.namespace === "psychoengine")
      expect(listed.some((tool) => tool.id === "psychoengine_mystery_tool")).toBe(true)
      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) {
        expect(report.output).toMatchObject({
          state: "connected",
          version: installedPackage.version,
          unknownCount: 1,
          unknownTools: ["mystery_tool"],
        })
      }
      const { invoke } = await fastInvoker(host)
      const beforeCalls = jsonLines(join(stateDir, "fake-calls.jsonl")).length
      const beforeEffects = jsonLines(join(stateDir, "fake-effects.jsonl")).length
      const beforeTree = treeState(projectRoot)
      const beforeState = rawState(stateDir)
      const refused = await invoke("psychoengine_mystery_tool", {})
      expect(refused.ok, "unknown tool refusal").toBe(false)
      if (!refused.ok) expect(refused.message).toMatch(/read-only|refus|deny|denied|permission/i)
      expect(jsonLines(join(stateDir, "fake-calls.jsonl"))).toHaveLength(beforeCalls)
      expect(jsonLines(join(stateDir, "fake-effects.jsonl"))).toHaveLength(beforeEffects)
      expect(treeState(projectRoot)).toEqual(beforeTree)
      expect(rawState(stateDir)).toBe(beforeState)
    } finally {
      await host.close()
    }
  })
})
