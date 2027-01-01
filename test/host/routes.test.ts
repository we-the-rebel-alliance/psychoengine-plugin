import "./isolate.js"
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { evaluate } from "@we-the-rebel-alliance/plugin-contract/access"
import { agentBlocked, type Agents } from "./agents.js"
import { startHost } from "./harness.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const work = realpathSync(mkdtempSync(join(repo, "test", ".routes-")))
const fakePe = join(repo, "test", "fixtures", "fake-pe.mjs")

interface RouteExpectation {
  readonly class: "read" | "write" | "export" | "delete" | "send" | "share" | "admin"
  readonly kind: "plugin" | "dispatcher" | "operation"
  readonly operation: string | null
  readonly domain: string | null
  readonly boundary: "positive-invalid" | "dispatcher" | "stateful-invalid-denied" | "restricted-denied" | "restricted-invalid"
  readonly restricted?: string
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
let packageDir = ""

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
})

afterAll(() => rmSync(work, { recursive: true, force: true }))

setDefaultTimeout(300_000)

describe("packed candidate route coverage", () => {
  test("all 320 reviewed method IDs expose the expected independent classes and guarded permission boundaries", async () => {
    expect(methods).toHaveLength(320)
    expect(new Set(methods.map(([, expectation]) => expectation.operation).filter((entry) => entry !== null)).size).toBe(317)
    expect(expectations.methods.status?.class).toBe("read")
    expect(expectations.methods.report?.class).toBe("read")
    expect(expectations.methods["mcp:call"]?.class).toBe("admin")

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
          const rpc = await host.call(method, {})
          expect(rpc.ok, method).toBe(true)
          if (rpc.ok) {
            if (method === "status") expect(rpc.output).toMatchObject({ name: "psychoengine", accounts: [] })
            else expect(rpc.output).toMatchObject({ state: "connected", version: "0.0.6" })
          }
          const invalid = await host.call(method, { unexpected: true })
          expect(invalid.ok, `${method} invalid input`).toBe(false)
          continue
        }
        if (method === "mcp:call") {
          const beforeEffects = effects().length
          const beforeCalls = calls().length
          const beforeRevision = revisionOf()
          const accepted = await invoke("psychoengine_call", { name: "scene.query", session: "s_fake", args: {} })
          expect(accepted.ok, "call positive read").toBe(true)
          const readCalls = calls().slice(beforeCalls)
          expect(readCalls).toHaveLength(1)
          expect(readCalls[0]).toMatchObject({ tool: "call", operation: "scene.query" })
          expect(readCalls[0]?.isError).not.toBe(true)
          expect(effects()).toHaveLength(beforeEffects)
          expect(revisionOf()).toBe(beforeRevision)

          const beforeWriteCalls = calls().length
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

          const beforeInvalid = calls().length
          const unknown = await invoke("psychoengine_call", { name: "unknown.operation", session: "s_fake", args: {} })
          expect(unknown.ok, "unknown operation refused").toBe(false)
          if (!unknown.ok) expect(unknown.message).toContain("unknown_operation")
          const unknownCalls = calls().slice(beforeInvalid)
          expect(unknownCalls).toHaveLength(1)
          expect(unknownCalls[0]?.error).toContain("unknown_operation")

          const beforeKeyless = calls().length
          const keyless = await invoke("psychoengine_call", { name: "scene.patch", session: "s_fake", args: { ops: [] } })
          expect(keyless.ok, "keyless call refused").toBe(false)
          if (!keyless.ok) expect(keyless.message).toContain("request_key_required")
          const keylessCalls = calls().slice(beforeKeyless)
          expect(keylessCalls).toHaveLength(1)
          expect(keylessCalls[0]?.code).toBe("request_key_required")
          expect(effects()).toHaveLength(beforeEffects + 1)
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
          const positive = await invoke(toolId, { session: "s_fake" })
          expect(positive.ok, `${method} positive read: ${positive.ok ? "" : positive.message}`).toBe(true)
          if (positive.ok) expect((positive.output as Record<string, unknown> | undefined)?.isError).not.toBe(true)
          const readCalls = calls().slice(beforeCalls)
          expect(readCalls, method).toHaveLength(1)
          expect(readCalls[0], method).toMatchObject({ tool: toolName, operation })
          expect(readCalls[0]?.isError, method).not.toBe(true)
          expect(readCalls[0]?.error, method).toBeUndefined()
          expect(effects(), method).toHaveLength(beforeEffects)
          expect(revisionOf(), method).toBe(beforeRevision)

          const invalidBefore = calls().length
          if (fixedReadOperations.has(operation)) {
            const invalid = await invoke("psychoengine_call", { name: operation, session: "s_fake", args: null })
            expect(invalid.ok, `${method} invalid fixed arguments`).toBe(false)
          } else {
            const invalid = await invoke(toolId, {})
            expect(invalid.ok, `${method} invalid session`).toBe(false)
            if (!invalid.ok) expect(invalid.message, method).toMatch(/different session/i)
          }
          const invalidCalls = calls().slice(invalidBefore)
          expect(invalidCalls, method).toHaveLength(1)
          expect(invalidCalls[0]?.operation, method).toBe(operation)
          expect(invalidCalls[0]?.error, method).toBeDefined()
          expect(effects(), method).toHaveLength(beforeEffects)
          expect(revisionOf(), method).toBe(beforeRevision)
        } else if (expectation.boundary === "stateful-invalid-denied") {
          const beforeEffects = effects().length
          const beforeCalls = calls().length
          const beforeRevision = revisionOf()
          const requestKey = `route-pos-${indexed}`
          const args = toolsetOperations.has(operation)
            ? { session: "s_fake", domains: ["scene"], requestKey }
            : { session: "s_fake", requestKey }
          const positive = await invoke(toolId, args)
          expect(positive.ok, `${method} positive synthetic: ${positive.ok ? "" : positive.message}`).toBe(true)
          if (positive.ok) expect((positive.output as Record<string, unknown> | undefined)?.isError).not.toBe(true)
          const statefulCalls = calls().slice(beforeCalls)
          expect(statefulCalls, method).toHaveLength(1)
          expect(statefulCalls[0], method).toMatchObject({ tool: toolName, operation })
          expect(statefulCalls[0]?.isError, method).not.toBe(true)
          expect(statefulCalls[0]?.error, method).toBeUndefined()
          expect(effects(), method).toHaveLength(beforeEffects + 1)
          expect(effects().at(-1), method).toMatchObject({ tool: toolName, operation, requestKey })
          if (toolsetOperations.has(operation)) {
            expect(revisionOf(), method).toBe(beforeRevision)
            if (positive.ok) expect((positive.output as Record<string, unknown>).requestKey, method).toBe(requestKey)
          } else if (operation === "scene.patch" || operation === "tx.commit") {
            expect(revisionOf(), method).not.toBe(beforeRevision)
            if (positive.ok) expect((positive.output as Record<string, unknown>).operation, method).toBe(operation)
          } else {
            expect(revisionOf(), method).toBe(beforeRevision)
            if (positive.ok) expect((positive.output as Record<string, unknown>).operation, method).toBe(operation)
          }

          const invalidEffects = effects().length
          const invalidBefore = calls().length
          const invalidRevision = revisionOf()
          const keylessArgs = toolsetOperations.has(operation) ? { session: "s_fake", domains: ["scene"] } : { session: "s_fake" }
          const keyless = await invoke(toolId, keylessArgs)
          expect(keyless.ok, `${method} keyless invalid`).toBe(false)
          const keylessCalls = calls().slice(invalidBefore)
          expect(keylessCalls, method).toHaveLength(1)
          expect(keylessCalls[0], method).toMatchObject({ tool: toolName, operation })
          expect(keylessCalls[0]?.code, method).toBe("request_key_required")
          expect(effects(), method).toHaveLength(invalidEffects)
          expect(revisionOf(), method).toBe(invalidRevision)
        } else if (expectation.boundary === "restricted-invalid") {
          const beforeEffects = effects().length
          const beforeCalls = calls().length
          const beforeRevision = revisionOf()
          const invalid = await invoke(toolId, {})
          expect(invalid.ok, `${method} restricted invalid`).toBe(false)
          if (!invalid.ok) expect(invalid.message, method).toMatch(/different session/i)
          const restrictedCalls = calls().slice(beforeCalls)
          expect(restrictedCalls, method).toHaveLength(1)
          expect(restrictedCalls[0], method).toMatchObject({ tool: toolName, operation })
          expect(restrictedCalls[0]?.error, method).toMatch(/different session/i)
          expect(effects(), method).toHaveLength(beforeEffects)
          expect(revisionOf(), method).toBe(beforeRevision)
        } else {
          expect(expectation.boundary, method).toBe("restricted-denied")
          expect(expectation.restricted, method).toBeTruthy()
        }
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
        const refused = await invoke(action, { session: "s_fake", requestKey: `readonly-${action}` })
        expect(refused.ok, `${method} read-only guard`).toBe(false)
        if (!refused.ok) expect(refused.message, method).toMatch(/read-only|refus|deny|denied|permission/i)
        expect(jsonLines(readOnlyEffects), method).toHaveLength(beforeEffects)
        expect(jsonLines(readOnlyCalls), method).toHaveLength(beforeCalls)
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
          unknownCount: 1,
          unknownTools: ["mystery_tool"],
        })
      }
      const { invoke } = await fastInvoker(host)
      const beforeCalls = jsonLines(join(stateDir, "fake-calls.jsonl")).length
      const beforeEffects = jsonLines(join(stateDir, "fake-effects.jsonl")).length
      const refused = await invoke("psychoengine_mystery_tool", {})
      expect(refused.ok, "unknown tool refusal").toBe(false)
      if (!refused.ok) expect(refused.message).toMatch(/read-only|refus|deny|denied|permission/i)
      expect(jsonLines(join(stateDir, "fake-calls.jsonl"))).toHaveLength(beforeCalls)
      expect(jsonLines(join(stateDir, "fake-effects.jsonl"))).toHaveLength(beforeEffects)
    } finally {
      await host.close()
    }
  })
})
