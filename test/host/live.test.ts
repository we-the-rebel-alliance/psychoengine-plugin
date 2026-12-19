import { ORIGINAL_HOME, ORIGINAL_PSYCHOENGINE_BIN, ORIGINAL_XDG_DATA_HOME } from "./isolate.js"
import { describe, expect, setDefaultTimeout, test } from "bun:test"
import { spawn, spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { startHost } from "./harness.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const manifest = JSON.parse(readFileSync(join(repo, "manifest", "psychoengine.json"), "utf8")) as {
  version: string
  operations: { name: string; class: string; effect: string; grant: string }[]
  targets: Record<string, { executable: { sha256: string } }>
}
const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { capabilities: { methods: Record<string, { class: string; operations?: string[] }> } }
const fixture = JSON.parse(readFileSync(join(repo, "test", "fixtures", "live-tools.json"), "utf8")) as { default: string[]; tools: { name: string; operation: string }[] }
const fakePe = join(repo, "test", "fixtures", "fake-pe.mjs")

function findRealPe(): string | undefined {
  const candidates = [
    ORIGINAL_PSYCHOENGINE_BIN,
    ORIGINAL_HOME ? join(ORIGINAL_HOME, ".local", "share", "psychoengine", "versions", manifest.version, "bin", "pe") : "",
    ORIGINAL_XDG_DATA_HOME ? join(ORIGINAL_XDG_DATA_HOME, "psychoengine", "versions", manifest.version, "bin", "pe") : "",
    join(ORIGINAL_HOME || "/", ".local", "share", "psychoengine", "versions", manifest.version, "bin", "pe"),
  ].filter((entry) => entry !== "")
  return candidates.find((entry) => existsSync(entry))
}

const realPe = findRealPe()
const realHome = realPe === undefined ? undefined : dirname(dirname(realPe))
const realBrowserCache = [join(ORIGINAL_HOME, "Library", "Caches", "PsychoEngine", "browser"), join(ORIGINAL_HOME, ".cache", "PsychoEngine", "browser")].find((entry) => existsSync(entry))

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

setDefaultTimeout(180_000)

describe("live PsychoEngine 0.2.2 parity", () => {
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

  test("manifest operations and MCP tool classifications match live pe api and pe mcp when pe is installed", () => {
    if (realPe === undefined) return
    const api = JSON.parse(spawnSync(realPe, ["api", "--json"], { encoding: "utf8", timeout: 30_000 }).stdout) as {
      engine: string
      commands: { name: string; effect: string; grant: string }[]
    }
    expect(api.engine).toBe("0.2.2")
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
      expect(method.class).toBe(recorded!.class)
      expect(method.operations).toEqual([command.name])
    }
    expect(pkg.capabilities.methods["mcp:call"]?.class).toBe("admin")
    expect(pkg.capabilities.methods["mcp:script_run"]?.class).toBe("admin")
    expect(pkg.capabilities.methods["mcp:call"]?.operations?.length).toBe(api.commands.length)
    expect(pkg.capabilities.methods["mcp:*"]?.class).toBe("admin")

    const defaultTools = staticMcp(realPe, [])
    expect(defaultTools.map((tool) => tool.name).sort()).toEqual([...fixture.default].sort())
    for (const tool of defaultTools) {
      expect(tool.outputSchema).toBeDefined()
      expect(pkg.capabilities.methods[`mcp:${tool.name}`], tool.name).toBeDefined()
    }
    const noSchema = staticMcp(realPe, ["--no-output-schema"])
    expect(noSchema.length).toBe(8)
    expect(noSchema.every((tool) => tool.outputSchema === undefined)).toBe(true)

    const direct = staticMcp(realPe, ["--direct"])
    expect(direct.length).toBe(api.commands.length + 1)
    expect(direct.map((tool) => tool.name).sort()).toEqual([...fixture.tools.map((tool) => tool.name), "call"].sort())
    for (const tool of direct) expect(pkg.capabilities.methods[`mcp:${tool.name}`], tool.name).toBeDefined()

    for (const toolsFlag of ["scene,project,schema", "fab,view"]) {
      const live = staticMcp(realPe, ["--tools", toolsFlag, "--grants", "read"])
      const fake = staticMcp(fakePe, ["--tools", toolsFlag, "--grants", "read"])
      expect(fake.map((tool) => tool.name).sort()).toEqual(live.map((tool) => tool.name).sort())
      for (const tool of live) expect(pkg.capabilities.methods[`mcp:${tool.name}`], tool.name).toBeDefined()
    }
  })

  test("live pe mcp supports toolset.load notifications, direct reads and read-only grant refusal", async () => {
    if (realPe === undefined || realHome === undefined) return
    const work = mkdtempSync(join(realpathSync("/tmp"), "pe-live-"))
    const env = { ENGINE_HOME: realHome, ENGINE_STATE: join(work, "state") }
    try {
      const run = (args: string[]) => spawnSync(realPe, args, { encoding: "utf8", env: { ...process.env, ...env }, timeout: 60_000 })
      const created = run(["project.create", "--path", join(work, "proj"), "--template", "blank", "--key", "create-1"])
      expect(created.status, created.stderr).toBe(0)
      const opened = run(["session.open", "--project", join(work, "proj"), "--key", "open-1"])
      expect(opened.status, opened.stderr).toBe(0)
      const session = (JSON.parse(opened.stdout) as { session: string }).session

      const mcp = spawnMcp(realPe, ["--session", session], env)
      try {
        await initialize(mcp)
        mcp.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
        const first = (await mcp.next()) as { result: { tools: { name: string }[]; _meta: { "engine/session": string } } }
        expect(first.result.tools.map((tool) => tool.name)).toEqual(fixture.default)
        expect(first.result._meta["engine/session"]).toBe(session)
        mcp.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "call", arguments: { name: "toolset.load", args: { domains: ["scene"], requestKey: "load-1" }, session } } })
        const loaded = (await mcp.next()) as { result?: { isError?: boolean; structuredContent?: { loaded?: string[] } } }
        expect(loaded.result?.isError).toBe(false)
        expect(loaded.result?.structuredContent?.loaded).toContain("scene")
        const notification = (await mcp.next()) as { method?: string }
        expect(notification.method).toBe("notifications/tools/list_changed")
        mcp.send({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} })
        const second = (await mcp.next()) as { result: { tools: { name: string }[] } }
        expect(second.result.tools.map((tool) => tool.name)).toContain("scene_query")
        mcp.send({ jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "scene_query", arguments: { session, limit: 2 } } })
        const query = (await mcp.next()) as { result?: { isError?: boolean; structuredContent?: { total?: number } } }
        expect(query.result?.isError).toBe(false)
        expect(typeof query.result?.structuredContent?.total).toBe("number")
      } finally {
        mcp.close()
      }

      const readonly = spawnMcp(realPe, ["--grants", "read", "--tools", "scene,project,schema", "--session", session], env)
      try {
        await initialize(readonly)
        readonly.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
        const listed = (await readonly.next()) as { result: { tools: { name: string }[] } }
        expect(listed.result.tools).toHaveLength(18)
        expect(listed.result.tools.map((tool) => tool.name)).toContain("scene_query")
        for (const [index, name, args] of [
          [3, "scene_query", { session, limit: 2 }],
          [4, "project_inspect", { session }],
          [5, "project_validate", { session }],
          [6, "schema_list", {}],
        ] as const) {
          readonly.send({ jsonrpc: "2.0", id: index, method: "tools/call", params: { name, arguments: args } })
          const answer = (await readonly.next()) as { id?: number; result?: { isError?: boolean }; error?: unknown }
          expect(answer.id).toBe(index)
          expect(answer.result, name).toBeDefined()
          expect(answer.result?.isError, name).toBe(false)
        }
        for (const [index, name, args] of [
          [7, "scene_plan", { session, base: "r_0", ops: [] }],
          [8, "scene_patch", { session, base: "r_0", ops: [], requestKey: "patch-1" }],
        ] as const) {
          readonly.send({ jsonrpc: "2.0", id: index, method: "tools/call", params: { name, arguments: args } })
          const answer = (await readonly.next()) as { result?: { isError?: boolean; content?: { text?: string }[] } }
          expect(answer.result?.isError, name).toBe(true)
          expect(answer.result?.content?.[0]?.text ?? "").toContain("capability_denied")
        }
      } finally {
        readonly.close()
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })

  test("OpenCode 2.6.4 connects to real pe 0.2.2 with pinned verification and enforces read-only host rules", async () => {
    if (realPe === undefined || realHome === undefined) return
    const work = mkdtempSync(join(realpathSync("/tmp"), "pe-host-live-"))
    const state = join(work, "state")
    try {
      const env = { ENGINE_HOME: realHome, ENGINE_STATE: state }
      const run = (args: string[]) => spawnSync(realPe, args, { encoding: "utf8", env: { ...process.env, ...env }, timeout: 60_000 })
      expect(run(["project.create", "--path", join(work, "proj"), "--template", "blank", "--key", "create-1"]).status).toBe(0)
      const opened = run(["session.open", "--project", join(work, "proj"), "--key", "open-1"])
      expect(opened.status).toBe(0)
      const session = (JSON.parse(opened.stdout) as { session: string }).session

      const host = await startHost({ options: { path: realPe, verifyBinary: true, ...(realBrowserCache ? { browserCacheDir: realBrowserCache } : {}) } })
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

      const readonlyHost = await startHost({ options: { path: realPe, verifyBinary: true, access: "read-only", session, stateDir: state, ...(realBrowserCache ? { browserCacheDir: realBrowserCache } : {}) } })
      try {
        const tools = (await readonlyHost.probe().tool.list()).filter((t) => t.options?.namespace === "psychoengine")
        expect(tools).toHaveLength(20)
        expect(tools.some((t) => t.id === "psychoengine_scene_query")).toBe(true)
        const report = await readonlyHost.call("report", {})
        expect(report.ok).toBe(true)
        if (report.ok) expect(report.output).toMatchObject({ state: "connected", tools: 20, unknownCount: 0, accessMode: "read-only" })
      } finally {
        await readonlyHost.close()
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})
