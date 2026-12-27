import {
  ORIGINAL_ENGINE_HOME,
  ORIGINAL_HOME,
  ORIGINAL_PSYCHOENGINE_BIN,
  ORIGINAL_PSYCHOENGINE_HOME,
  ORIGINAL_REQUIRE_LIVE_PROOF,
  ORIGINAL_XDG_CACHE_HOME,
  ORIGINAL_XDG_DATA_HOME,
} from "./isolate.js"
import { describe, expect, setDefaultTimeout, test } from "bun:test"
import { spawn, spawnSync } from "node:child_process"
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { evaluate } from "@we-the-rebel-alliance/plugin-contract/access"
import { platformKey, readPsychoPin, verifyTargetDirVerified, type TargetPin } from "../../src/provider/native.js"
import { agentBlocked, type Agents, expectReadonlyAgentRules } from "./agents.js"
import { startHost } from "./harness.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const manifest = JSON.parse(readFileSync(join(repo, "manifest", "psychoengine.json"), "utf8")) as {
  version: string
  operations: { name: string; class: string; effect: string; grant: string }[]
}
const pin = readPsychoPin(repo)
const targetKey = platformKey()
const target = pin !== undefined && targetKey !== undefined ? pin.targets[targetKey] : undefined
const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { capabilities: { methods: Record<string, { class: string; operations?: string[]; effect?: string }> } }
const fixture = JSON.parse(readFileSync(join(repo, "test", "fixtures", "live-tools.json"), "utf8")) as { default: string[]; tools: { name: string; operation: string }[] }
const fakePe = join(repo, "test", "fixtures", "fake-pe.mjs")

interface LiveInstall {
  readonly pe: string
  readonly home: string
  readonly target: TargetPin
}

function candidateRoots(): { readonly source: string; readonly root: string }[] {
  const candidates: { readonly source: string; readonly root: string }[] = []
  const add = (source: string, root: string | undefined) => {
    if (root === undefined || root === "") return
    candidates.push({ source, root: resolve(root) })
  }
  const dataHome = ORIGINAL_XDG_DATA_HOME !== "" ? ORIGINAL_XDG_DATA_HOME : ORIGINAL_HOME !== "" ? join(ORIGINAL_HOME, ".local", "share") : ""
  const cacheBase =
    ORIGINAL_XDG_CACHE_HOME !== ""
      ? ORIGINAL_XDG_CACHE_HOME
      : ORIGINAL_HOME !== ""
        ? process.platform === "darwin"
          ? join(ORIGINAL_HOME, "Library", "Caches")
          : join(ORIGINAL_HOME, ".cache")
        : ""
  if (ORIGINAL_PSYCHOENGINE_BIN !== "") {
    const binary = resolve(ORIGINAL_PSYCHOENGINE_BIN)
    let resolved = binary
    try {
      resolved = realpathSync(binary)
    } catch {
      // Keep the unresolved candidate so the missing binary appears in the verification reasons.
    }
    add("PSYCHOENGINE_BIN", dirname(dirname(resolved)))
  }
  add("ENGINE_HOME", ORIGINAL_ENGINE_HOME)
  if (pin !== undefined) {
    if (ORIGINAL_PSYCHOENGINE_HOME !== "") {
      add("PSYCHOENGINE_HOME versions", join(ORIGINAL_PSYCHOENGINE_HOME, "versions", pin.version))
      add("PSYCHOENGINE_HOME root", ORIGINAL_PSYCHOENGINE_HOME)
    }
    if (dataHome !== "") add("XDG_DATA_HOME", join(dataHome, "psychoengine", "versions", pin.version))
    if (ORIGINAL_HOME !== "") add("HOME versions", join(ORIGINAL_HOME, ".local", "share", "psychoengine", "versions", pin.version))
    if (cacheBase !== "" && targetKey !== undefined && target !== undefined) {
      add("pinned cache", join(cacheBase, "psychoengine-plugin", "native", pin.version, targetKey, target.rootDir))
    }
  }
  return candidates
}

function findVerifiedLiveInstall(): { readonly install?: LiveInstall; readonly reasons: readonly string[] } {
  if (pin === undefined) return { reasons: ["manifest/psychoengine.json is missing or invalid"] }
  if (targetKey === undefined || target === undefined) return { reasons: [`manifest/psychoengine.json has no pinned target for ${process.platform}-${process.arch}`] }
  const reasons: string[] = []
  const seen = new Set<string>()
  for (const candidate of candidateRoots()) {
    let root: string
    try {
      root = realpathSync(candidate.root)
    } catch {
      reasons.push(`${candidate.source} is missing at ${candidate.root}`)
      continue
    }
    if (seen.has(root)) continue
    seen.add(root)
    if (!existsSync(join(root, "distribution.json"))) {
      reasons.push(`${candidate.source} has no distribution.json at ${root}`)
      continue
    }
    const checked = verifyTargetDirVerified(root, target, pin.version)
    if (!checked.ok) {
      reasons.push(`${candidate.source} failed pinned verification: ${checked.reason}`)
      continue
    }
    return { install: { pe: checked.pePath, home: root, target }, reasons }
  }
  return { reasons }
}

const discoveredLive = findVerifiedLiveInstall()
const liveInstall = discoveredLive.install
const liveReady = liveInstall !== undefined
const realBrowserCache = ORIGINAL_HOME === "" ? undefined : [join(ORIGINAL_HOME, "Library", "Caches", "PsychoEngine", "browser"), join(ORIGINAL_HOME, ".cache", "PsychoEngine", "browser")].find((entry) => existsSync(entry))

function liveInstallOrThrow(): LiveInstall {
  if (liveInstall === undefined) throw new Error("no verified pinned pe 0.2.2 installation is available")
  return liveInstall
}

if (ORIGINAL_REQUIRE_LIVE_PROOF === "1" && liveInstall === undefined) {
  const detail = discoveredLive.reasons.length > 0 ? discoveredLive.reasons.join("; ") : "no candidate installation found"
  throw new Error(`PSYCHOENGINE_REQUIRE_LIVE_PROOF=1 requires a verified pinned pe ${manifest.version} installation with matching distribution.json; offline fake-pe tests are not live proof (${detail})`)
}

function spawnMcp(pe: string, args: string[], env: Record<string, string> = {}) {
  const child = spawn(pe, ["mcp", ...args], { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] })
  let buffer = ""
  const queue: Record<string, unknown>[] = []
  const waiters: ((message: Record<string, unknown> | null) => void)[] = []
  let closed = false
  child.stdout.setEncoding("utf8")
  child.stdout.on("data", (chunk: string) => {
    buffer += chunk
    let index = buffer.indexOf("\n")
    while (index !== -1) {
      const line = buffer.slice(0, index).trim()
      buffer = buffer.slice(index + 1)
      if (line !== "") {
        const message = JSON.parse(line) as Record<string, unknown>
        const waiter = waiters.shift()
        if (waiter) waiter(message)
        else queue.push(message)
      }
      index = buffer.indexOf("\n")
    }
  })
  child.on("exit", () => {
    closed = true
    for (const waiter of waiters.splice(0)) waiter(null)
  })
  const next = (timeoutMs = 15_000): Promise<Record<string, unknown> | null> => {
    const queued = queue.shift()
    if (queued !== undefined) return Promise.resolve(queued)
    if (closed) return Promise.resolve(null)
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), timeoutMs)
      waiters.push((message) => {
        clearTimeout(timer)
        resolve(message)
      })
    })
  }
  const send = (message: Record<string, unknown>) => child.stdin.write(`${JSON.stringify(message)}\n`)
  const close = () => {
    child.stdin.end()
    child.kill()
  }
  return { next, send, close }
}

async function initialize(mcp: ReturnType<typeof spawnMcp>) {
  mcp.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "parity", version: "0.1" } } })
  const init = await mcp.next()
  expect((init as { id?: number } | null)?.id).toBe(1)
}

function staticMcp(pe: string, args: string[], env: Record<string, string> = {}) {
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "parity", version: "0.1" } } },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
  ]
  const result = spawnSync(pe, ["mcp", ...args], {
    input: `${requests.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
    encoding: "utf8",
    env: { ...process.env, ...env },
    maxBuffer: 16 * 1024 * 1024,
    timeout: 30_000,
  })
  const lines = result.stdout
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as { id?: number; result?: { tools?: { name: string; outputSchema?: unknown }[] } })
  const listed = lines.find((line) => line.id === 2)
  return listed?.result?.tools ?? []
}

interface ToolAnswer {
  readonly id?: number
  readonly result?: { readonly isError?: boolean; readonly structuredContent?: Record<string, unknown>; readonly content?: { readonly text?: string }[] }
  readonly error?: unknown
}

async function callTool(mcp: ReturnType<typeof spawnMcp>, id: number, name: string, args: Record<string, unknown>): Promise<ToolAnswer> {
  mcp.send({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
  const answer = (await mcp.next()) as ToolAnswer | null
  expect(answer?.id).toBe(id)
  return answer ?? {}
}

function refusalText(answer: ToolAnswer): string {
  const content = answer.result?.content?.map((part) => part.text ?? "").join("\n") ?? ""
  return `${content} ${answer.error === undefined ? "" : JSON.stringify(answer.error)}`
}

setDefaultTimeout(180_000)

describe("offline synthetic PsychoEngine toolset parity", () => {
  test("the fake pe mcp emits tools/list_changed after toolset.load and honours read grants", async () => {
    const mcp = spawnMcp(fakePe, ["--session", "s_fake"])
    try {
      await initialize(mcp)
      mcp.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
      const first = (await mcp.next()) as { result: { tools: { name: string }[] } }
      expect(first.result.tools.length).toBe(8)
      mcp.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "call", arguments: { name: "toolset.load", args: { domains: ["scene"], requestKey: "load-1" }, session: "s_fake" } } })
      const loaded = (await mcp.next()) as { id: number; result: { structuredContent: { loaded: string[] } } }
      expect(loaded.id).toBe(3)
      expect(loaded.result.structuredContent.loaded).toContain("scene")
      const notification = (await mcp.next()) as { method?: string }
      expect(notification.method).toBe("notifications/tools/list_changed")
      mcp.send({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} })
      const second = (await mcp.next()) as { result: { tools: { name: string }[] } }
      expect(second.result.tools.map((tool) => tool.name)).toContain("scene_query")
    } finally {
      mcp.close()
    }
  })
})

describe("live PsychoEngine 0.2.2 parity proof (verified pinned install, skipped without one)", () => {
  test.skipIf(!liveReady)("manifest operations and MCP tool classifications match live pe api and pe mcp", () => {
    const { pe } = liveInstallOrThrow()
    const api = JSON.parse(spawnSync(pe, ["api", "--json"], { encoding: "utf8", timeout: 30_000 }).stdout) as {
      engine: string
      commands: { name: string; effect: string; grant: string }[]
    }
    expect(api.engine).toBe("0.2.2")
    expect(api.commands.length).toBe(317)
    expect(api.commands.length).toBe(manifest.operations.length)
    const classified = new Map(manifest.operations.map((operation) => [operation.name, operation]))
    for (const command of api.commands) {
      const recorded = classified.get(command.name)
      expect(recorded, command.name).toBeDefined()
      expect(recorded!.effect).toBe(command.effect)
      expect(recorded!.grant).toBe(command.grant)
      expect(["read", "write", "export", "send", "delete", "admin"]).toContain(recorded!.class)
      const method = pkg.capabilities.methods[`mcp:${command.name.replaceAll(".", "_")}`]
      expect(method, command.name).toBeDefined()
      expect(method.class).toBe(
        command.name === "plugin.package.publish" ||
          command.name === "fab.acquire" ||
          command.name === "network.listen"
          ? "share"
          : recorded!.class,
      )
      expect(method.operations).toEqual([command.name])
      const expectedEffect = recorded!.class === "read" ? undefined : "ask"
      expect(method.effect, command.name).toBe(expectedEffect)
    }
    expect(pkg.capabilities.methods["mcp:call"]?.class).toBe("admin")
    expect(pkg.capabilities.methods["mcp:script_run"]?.class).toBe("admin")
    expect(pkg.capabilities.methods["mcp:call"]?.operations?.length).toBe(api.commands.length)
    expect(pkg.capabilities.methods["mcp:call"]?.operations).toContain("fab.acquire")
    expect(pkg.capabilities.methods["mcp:fab_acquire"]?.class).toBe("share")
    expect(pkg.capabilities.methods["mcp:fab_acquire"]?.effect).toBe("ask")
    expect(pkg.capabilities.methods["mcp:*"]).toBeUndefined()

    const defaultTools = staticMcp(pe, [])
    expect(defaultTools.map((tool) => tool.name).sort()).toEqual([...fixture.default].sort())
    for (const tool of defaultTools) {
      expect(tool.outputSchema).toBeDefined()
      expect(pkg.capabilities.methods[`mcp:${tool.name}`], tool.name).toBeDefined()
    }
    const noSchema = staticMcp(pe, ["--no-output-schema"])
    expect(noSchema.length).toBe(8)
    expect(noSchema.every((tool) => tool.outputSchema === undefined)).toBe(true)

    const direct = staticMcp(pe, ["--direct"])
    expect(direct.length).toBe(api.commands.length + 1)
    expect(direct.map((tool) => tool.name).sort()).toEqual([...fixture.tools.map((tool) => tool.name), "call"].sort())
    for (const tool of direct) expect(pkg.capabilities.methods[`mcp:${tool.name}`], tool.name).toBeDefined()

    for (const toolsFlag of ["scene,project,schema", "fab,view"]) {
      const live = staticMcp(pe, ["--tools", toolsFlag, "--grants", "read"])
      const fake = staticMcp(fakePe, ["--tools", toolsFlag, "--grants", "read"])
      expect(fake.map((tool) => tool.name).sort()).toEqual(live.map((tool) => tool.name).sort())
      for (const tool of live) expect(pkg.capabilities.methods[`mcp:${tool.name}`], tool.name).toBeDefined()
    }
  })

  test.skipIf(!liveReady)("live pe mcp supports toolset.load notifications, direct reads, negative request checks and read-only denial", async () => {
    const { pe, home } = liveInstallOrThrow()
    const work = mkdtempSync(join(realpathSync("/tmp"), "pe-live-"))
    const projectDir = join(work, "proj")
    const env = { ENGINE_HOME: home, ENGINE_STATE: join(work, "state") }
    const patchOps = [{ op: "game.set", field: "environment.sunStrength", value: 4.7 }]
    try {
      const run = (args: string[]) => spawnSync(pe, args, { encoding: "utf8", env: { ...process.env, ...env }, timeout: 60_000 })
      const created = run(["project.create", "--path", projectDir, "--template", "blank", "--key", "create-1"])
      expect(created.status, created.stderr).toBe(0)
      const opened = run(["session.open", "--project", projectDir, "--key", "open-1"])
      expect(opened.status, opened.stderr).toBe(0)
      const session = (JSON.parse(opened.stdout) as { session: string }).session

      const mcp = spawnMcp(pe, ["--session", session], env)
      try {
        await initialize(mcp)
        mcp.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
        const first = (await mcp.next()) as { result: { tools: { name: string }[]; _meta: { "engine/session": string } } }
        expect(first.result.tools.map((tool) => tool.name)).toEqual(fixture.default)
        expect(first.result._meta["engine/session"]).toBe(session)

        const keylessLoad = await callTool(mcp, 3, "call", { name: "toolset.load", args: { domains: ["scene"] }, session })
        expect(keylessLoad.result?.isError).toBe(true)
        expect(refusalText(keylessLoad)).toMatch(/request.?key/i)

        const loaded = await callTool(mcp, 4, "call", { name: "toolset.load", args: { domains: ["scene"], requestKey: "load-1" }, session })
        expect(loaded.result?.isError).toBe(false)
        expect(loaded.result?.structuredContent?.loaded).toContain("scene")
        const notification = (await mcp.next()) as { method?: string }
        expect(notification.method).toBe("notifications/tools/list_changed")
        mcp.send({ jsonrpc: "2.0", id: 5, method: "tools/list", params: {} })
        const second = (await mcp.next()) as { result: { tools: { name: string }[] } }
        expect(second.result.tools.map((tool) => tool.name)).toContain("scene_query")

        const query = await callTool(mcp, 6, "scene_query", { session, limit: 2 })
        expect(query.result?.isError).toBe(false)
        expect(typeof query.result?.structuredContent?.total).toBe("number")
        const beforeRevision = query.result?.structuredContent?.revision
        expect(typeof beforeRevision).toBe("string")

        const keylessPatch = await callTool(mcp, 7, "call", { name: "scene.patch", args: { base: beforeRevision, ops: patchOps }, session })
        expect(keylessPatch.result?.isError).toBe(true)
        expect(refusalText(keylessPatch)).toMatch(/request.?key/i)
        const afterKeyless = await callTool(mcp, 8, "scene_query", { session, limit: 2 })
        expect(afterKeyless.result?.structuredContent?.revision).toBe(beforeRevision)

        const firstPatchArgs = { base: beforeRevision, ops: patchOps, requestKey: "patch-1" }
        const patch = await callTool(mcp, 9, "call", { name: "scene.patch", args: firstPatchArgs, session })
        expect(patch.result?.isError).toBe(false)
        const firstRevision = patch.result?.structuredContent?.revision
        expect(typeof firstRevision).toBe("string")
        expect(firstRevision).not.toBe(beforeRevision)

        const replay = await callTool(mcp, 10, "call", { name: "scene.patch", args: firstPatchArgs, session })
        expect(replay.result?.isError).toBe(false)
        expect(replay.result?.structuredContent?.revision).toBe(firstRevision)

        const reused = await callTool(mcp, 11, "call", {
          name: "scene.patch",
          args: { base: firstRevision, ops: [{ op: "game.set", field: "environment.sunStrength", value: 5.2 }], requestKey: "patch-1" },
          session,
        })
        expect(reused.result?.isError).toBe(true)
        expect(refusalText(reused)).toMatch(/conflict|request.?key|different|argument|payload/i)

        const stale = await callTool(mcp, 12, "call", {
          name: "scene.patch",
          args: { base: beforeRevision, ops: patchOps, requestKey: "patch-2" },
          session,
        })
        expect(stale.result?.isError).toBe(true)
        expect(refusalText(stale)).toMatch(/conflict|stale|revision|base/i)
        const after = await callTool(mcp, 13, "scene_query", { session, limit: 2 })
        expect(after.result?.structuredContent?.revision).toBe(firstRevision)
      } finally {
        mcp.close()
      }

      const readonly = spawnMcp(pe, ["--grants", "read", "--tools", "scene,project,schema", "--session", session], env)
      try {
        await initialize(readonly)
        readonly.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
        const listed = (await readonly.next()) as { result: { tools: { name: string }[] } }
        expect(listed.result.tools).toHaveLength(18)
        expect(listed.result.tools.map((tool) => tool.name)).toContain("scene_query")

        const query = await callTool(readonly, 3, "scene_query", { session, limit: 2 })
        expect(query.result?.isError).toBe(false)
        const beforeReadonly = query.result?.structuredContent?.revision
        expect(typeof beforeReadonly).toBe("string")
        for (const [index, name, args] of [
          [4, "project_inspect", { session }],
          [5, "project_validate", { session }],
          [6, "schema_list", {}],
        ] as const) {
          const answer = await callTool(readonly, index, name, args)
          expect(answer.result?.isError, name).toBe(false)
        }

        for (const [index, name, args] of [
          [7, "scene_plan", { session, base: beforeReadonly, ops: patchOps }],
          [8, "scene_patch", { session, base: beforeReadonly, ops: patchOps, requestKey: "denied-patch-1" }],
        ] as const) {
          const answer = await callTool(readonly, index, name, args)
          expect(answer.result?.isError, name).toBe(true)
          expect(refusalText(answer), name).toContain("capability_denied")
        }
        const deniedCapture = await callTool(readonly, 9, "call", {
          name: "render.capture",
          args: { requestKey: "denied-shot-1" },
          session,
        })
        expect(deniedCapture.result?.isError).toBe(true)
        expect(refusalText(deniedCapture)).toContain("capability_denied")
        const afterReadonly = await callTool(readonly, 10, "scene_query", { session, limit: 2 })
        expect(afterReadonly.result?.isError).toBe(false)
        expect(afterReadonly.result?.structuredContent?.revision).toBe(beforeReadonly)
      } finally {
        readonly.close()
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })

  test.skipIf(!liveReady)("OpenCode 2.6.7 connects to real pe 0.2.2 with pinned verification and enforces read-only host rules", async () => {
    const { pe, home } = liveInstallOrThrow()
    const work = mkdtempSync(join(realpathSync("/tmp"), "pe-host-live-"))
    const state = join(work, "state")
    try {
      const env = { ENGINE_HOME: home, ENGINE_STATE: state }
      const run = (args: string[]) => spawnSync(pe, args, { encoding: "utf8", env: { ...process.env, ...env }, timeout: 60_000 })
      expect(run(["project.create", "--path", join(work, "proj"), "--template", "blank", "--key", "create-1"]).status).toBe(0)
      const opened = run(["session.open", "--project", join(work, "proj"), "--key", "open-1"])
      expect(opened.status).toBe(0)
      const session = (JSON.parse(opened.stdout) as { session: string }).session

      const host = await startHost({ options: { path: pe, verifyBinary: true, ...(realBrowserCache ? { browserCacheDir: realBrowserCache } : {}) } })
      try {
        const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "psychoengine")
        expect(tools).toHaveLength(10)
        const report = await host.call("report", {})
        expect(report.ok).toBe(true)
        if (report.ok) {
          expect(report.output).toMatchObject({
            state: "connected",
            binary: { verified: true, tested: true },
            tools: 10,
            unknownCount: 0,
            doctor: { ready: true, inventory: { verified: true }, player: { ready: true }, skillReady: true },
            browser: { available: true, ...(realBrowserCache ? { ready: true } : {}) },
          })
        }
      } finally {
        await host.close()
      }

      const readonlyHost = await startHost({ options: { path: pe, verifyBinary: true, access: "read-only", session, stateDir: state, ...(realBrowserCache ? { browserCacheDir: realBrowserCache } : {}) } })
      try {
        const tools = (await readonlyHost.probe().tool.list()).filter((t) => t.options?.namespace === "psychoengine")
        expect(tools).toHaveLength(20)
        expect(tools.some((t) => t.id === "psychoengine_scene_query")).toBe(true)
        const report = await readonlyHost.call("report", {})
        expect(report.ok).toBe(true)
        if (report.ok) expect(report.output).toMatchObject({ state: "connected", tools: 20, unknownCount: 0, accessMode: "read-only" })

        const agents = (await readonlyHost.probe().agent.list()) as Agents
        expectReadonlyAgentRules(agents)
        const build = agents.data.find((agent) => agent.id === "build")
        expect(build).toBeDefined()
        expect(agentBlocked(build!), "build").toBe(false)
        expect(evaluate(build!.permissions as never, "psychoengine_scene_query", "*"), "build psychoengine_scene_query").toBe("allow")

        const hostSession = await readonlyHost.client.sessions.create({ agent: "build", location: readonlyHost.location })
        const context = {
          sessionID: hostSession.id,
          agent: "build",
          messageID: hostSession.id,
          id: hostSession.id,
          progress: async () => undefined,
          signal: new AbortController().signal,
          tool: { call: async () => { throw new Error("unexpected nested tool call") } },
        }
        const queryTool = tools.find((tool) => tool.id === "psychoengine_scene_query")
        const callEntry = tools.find((tool) => tool.id === "psychoengine_call")
        expect(queryTool).toBeDefined()
        expect(callEntry).toBeDefined()
        const queryOutput = async () => {
          const result = await queryTool!.execute({ session, limit: 2 }, context as never)
          return (result as { output?: Record<string, unknown> }).output
        }
        const before = await queryOutput()
        expect(typeof before?.revision).toBe("string")
        let denied = false
        try {
          const result = await callEntry!.execute(
            {
              name: "scene.patch",
              session,
              args: { base: before?.revision, ops: [{ op: "game.set", field: "environment.sunStrength", value: 4.7 }], requestKey: "readonly-host-denied-1" },
            },
            context as never,
          )
          const output = (result as { output?: Record<string, unknown>; content?: { text?: string }[] }).output
          const text = `${JSON.stringify(output ?? {})} ${(result as { content?: { text?: string }[] }).content?.map((part) => part.text ?? "").join(" ") ?? ""}`
          denied = (output as { isError?: boolean } | undefined)?.isError === true || /deny|denied|read-only|permission|capability/i.test(text)
        } catch (error) {
          denied = /deny|denied|read-only|permission|capability/i.test(error instanceof Error ? error.message : String(error))
        }
        expect(denied).toBe(true)
        const after = await queryOutput()
        expect(after?.revision).toBe(before?.revision)
      } finally {
        await readonlyHost.close()
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })

  test.skipIf(!liveReady)("live warm cache re-verifies tampered installed runtime before spawning", () => {
    const install = liveInstallOrThrow()
    const work = mkdtempSync(join(realpathSync("/tmp"), "pe-warm-live-"))
    const copyRoot = join(work, "engine")
    const dataHome = join(work, "data")
    const state = join(work, "state")
    const wrapper = join(repo, "bin", "mcp.mjs")
    const copiedPe = join(copyRoot, install.target.executable.relPath)
    const pinnedArgs = [
      "--pinned",
      install.target.executable.sha256,
      install.target.distribution.sha256,
      install.target.files["target/client/player_bg.wasm"]!.sha256,
    ]
    try {
      cpSync(install.home, copyRoot, { recursive: true })
      chmodSync(copiedPe, 0o755)
      const env = { ...process.env, XDG_DATA_HOME: dataHome, ENGINE_HOME: copyRoot, ENGINE_STATE: state }
      const warm = spawnSync(process.execPath, [wrapper, ...pinnedArgs, copiedPe, "version"], { encoding: "utf8", env, timeout: 60_000 })
      expect(warm.status, warm.stderr).toBe(0)
      const cacheFile = join(dataHome, "psychoengine-plugin", "cache", "binary-integrity.json")
      const cached = JSON.parse(readFileSync(cacheFile, "utf8")) as Record<string, unknown>
      expect(Object.keys(cached)).toEqual(expect.arrayContaining([copiedPe, join(copyRoot, "distribution.json"), join(copyRoot, "target", "client", "player_bg.wasm")]))
      writeFileSync(join(copyRoot, "target", "client", "player_bg.wasm"), "tampered after warm cache\n")
      const rejected = spawnSync(process.execPath, [wrapper, ...pinnedArgs, copiedPe, "version"], { encoding: "utf8", env, timeout: 60_000 })
      expect(rejected.status).toBe(78)
      expect(rejected.stderr).toContain("BINARY_UNVERIFIED")
      expect(rejected.stderr).toContain("player_bg.wasm")
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})
