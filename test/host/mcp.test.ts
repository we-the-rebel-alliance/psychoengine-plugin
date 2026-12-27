import "./isolate.js"
import { describe, expect, setDefaultTimeout, test } from "bun:test"
import { spawn, spawnSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as {
  capabilities: { methods: Record<string, { class: string; operations?: string[]; effect?: string }> }
}
const fixture = JSON.parse(readFileSync(join(repo, "test", "fixtures", "live-tools.json"), "utf8")) as {
  default: string[]
  tools: { name: string; operation: string; domain: string; class: string; grant: string }[]
}
const fakePe = join(repo, "test", "fixtures", "fake-pe.mjs")
const wrapper = join(repo, "bin", "mcp.mjs")
chmodSync(fakePe, 0o755)
chmodSync(wrapper, 0o755)

function spawnMcp(args: string[], env: Record<string, string> = {}) {
  const child = spawn(process.execPath, [wrapper, fakePe, "mcp", ...args], { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "pipe"] })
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
  mcp.send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "synthetic", version: "0.1" } } })
  const init = await mcp.next()
  expect((init as { id?: number } | null)?.id).toBe(1)
}

function staticTools(args: string[]): { name: string; outputSchema?: unknown }[] {
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "synthetic", version: "0.1" } } },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
  ]
  const result = spawnSync(process.execPath, [wrapper, fakePe, "mcp", ...args], {
    input: `${requests.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
    encoding: "utf8",
    env: { ...process.env },
    maxBuffer: 16 * 1024 * 1024,
    timeout: 30_000,
  })
  const lines = result.stdout
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as { id?: number; result?: { tools?: { name: string; outputSchema?: unknown }[] } })
  return lines.find((line) => line.id === 2)?.result?.tools ?? []
}

async function callTool(mcp: ReturnType<typeof spawnMcp>, id: number, name: string, args: Record<string, unknown>) {
  mcp.send({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } })
  return (await mcp.next()) as { id?: number; result?: { isError?: boolean; structuredContent?: Record<string, unknown>; content?: { text?: string }[] }; error?: { code: number; message: string } }
}

function errorCode(answer: { result?: { content?: { text?: string }[] }; error?: { message: string } }): string | undefined {
  const text = answer.result?.content?.[0]?.text
  if (text !== undefined) {
    try {
      const parsed = JSON.parse(text) as { code?: string }
      if (typeof parsed.code === "string") return parsed.code
    } catch {
      // fall through to the JSON-RPC error
    }
  }
  return answer.error?.message
}

function effectLines(stateDir: string): unknown[] {
  const file = join(stateDir, "fake-effects.jsonl")
  if (!existsSync(file)) return []
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line))
}

setDefaultTimeout(120_000)

describe("synthetic PsychoEngine MCP double through the plugin wrapper", () => {
  test("emits tools/list_changed after toolset.load and honours read grants", async () => {
    const mcp = spawnMcp(["--session", "s_fake"])
    try {
      await initialize(mcp)
      mcp.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
      const first = (await mcp.next()) as { result: { tools: { name: string }[] } }
      expect(first.result.tools.length).toBe(8)
      const loaded = await callTool(mcp, 3, "call", { name: "toolset.load", args: { domains: ["scene"], requestKey: "load-1" }, session: "s_fake" })
      expect(loaded.id).toBe(3)
      expect(loaded.result?.structuredContent?.loaded).toContain("scene")
      const notification = (await mcp.next()) as { method?: string }
      expect(notification.method).toBe("notifications/tools/list_changed")
      mcp.send({ jsonrpc: "2.0", id: 4, method: "tools/list", params: {} })
      const second = (await mcp.next()) as { result: { tools: { name: string }[] } }
      expect(second.result.tools.map((tool) => tool.name)).toContain("scene_query")
    } finally {
      mcp.close()
    }
  })

  test("pins every advertised direct tool to a concrete manifest row and matches class and operation", () => {
    const defaultTools = staticTools([])
    expect(defaultTools.map((tool) => tool.name).sort()).toEqual([...fixture.default].sort())
    expect(defaultTools.every((tool) => tool.outputSchema !== undefined)).toBe(true)
    const noSchema = staticTools(["--no-output-schema"])
    expect(noSchema.length).toBe(8)
    expect(noSchema.every((tool) => tool.outputSchema === undefined)).toBe(true)
    const direct = staticTools(["--direct"])
    expect(direct.length).toBe(fixture.tools.length + 1)
    expect(direct.map((tool) => tool.name).sort()).toEqual([...fixture.tools.map((tool) => tool.name), "call"].sort())
    for (const tool of direct) {
      const row = pkg.capabilities.methods[`mcp:${tool.name}`]
      expect(row, tool.name).toBeDefined()
      if (tool.name === "call") {
        expect(row).toMatchObject({ class: "admin", effect: "ask" })
        expect(row.operations).toHaveLength(fixture.tools.length)
        expect(row.operations).toContain("fab.acquire")
        expect([...(row.operations ?? [])].sort()).toEqual(fixture.tools.map((entry) => entry.operation).sort())
      } else {
        const expected = fixture.tools.find((entry) => entry.name === tool.name)!
        const expectedClass =
          expected.operation === "plugin.package.publish" ||
          expected.operation === "fab.acquire" ||
          expected.operation === "network.listen"
            ? "share"
            : expected.class
        expect(row).toMatchObject({ class: expectedClass, operations: [expected.operation] })
        if (expected.class !== "read") expect(row.effect, tool.name).toBe("ask")
        else expect(row.effect, tool.name).toBeUndefined()
      }
    }
    for (const toolsFlag of ["scene,project,schema", "fab,view"]) {
      const names = new Set(toolsFlag.split(","))
      const scoped = staticTools(["--tools", toolsFlag, "--grants", "read"])
      const expected = new Set(["guide", "search", "describe", "session_open", "session_list", "session_attach", "script_run", "call"])
      for (const tool of fixture.tools) {
        if (names.has(tool.domain)) expected.add(tool.name)
      }
      expect(scoped.map((tool) => tool.name).sort()).toEqual([...expected].sort())
      for (const tool of scoped) expect(pkg.capabilities.methods[`mcp:${tool.name}`], tool.name).toBeDefined()
    }
  })

  test("passes fab acquire through the direct tool and generic call while keeping free reads and confirmed import", async () => {
    const work = mkdtempSync(join(realpathSync("/tmp"), "pe-synthetic-fab-"))
    const stateDir = join(work, "state")
    mkdirSync(stateDir, { recursive: true })
    const env = { ENGINE_STATE: stateDir }
    try {
      const mcp = spawnMcp(["--session", "s_fake", "--tools", "fab"], env)
      try {
        await initialize(mcp)
        mcp.send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })
        const listed = (await mcp.next()) as { result: { tools: { name: string }[] } }
        expect(listed.result.tools.map((tool) => tool.name)).toContain("fab_acquire")

        const direct = await callTool(mcp, 3, "fab_acquire", { requestKey: "fab-direct-1", session: "s_fake" })
        expect(direct.result?.isError).toBe(false)
        expect(direct.result?.structuredContent).toMatchObject({ ok: true, operation: "fab.acquire", requestKey: "fab-direct-1" })
        const viaCall = await callTool(mcp, 4, "call", { name: "fab.acquire", args: { requestKey: "fab-call-1" }, session: "s_fake" })
        expect(viaCall.result?.isError).toBe(false)
        expect(viaCall.result?.structuredContent).toMatchObject({ ok: true, operation: "fab.acquire", requestKey: "fab-call-1" })
        expect(effectLines(stateDir)).toEqual([
          expect.objectContaining({ tool: "fab_acquire", operation: "fab.acquire", requestKey: "fab-direct-1" }),
          expect.objectContaining({ tool: "call", operation: "fab.acquire", requestKey: "fab-call-1" }),
        ])

        const credits = await callTool(mcp, 5, "call", { name: "fab.credits", args: {}, session: "s_fake" })
        expect(credits.result?.isError).toBe(false)
        expect(credits.result?.structuredContent).toMatchObject({ ok: true, operation: "fab.credits" })
        const directCredits = await callTool(mcp, 6, "fab_credits", { session: "s_fake" })
        expect(directCredits.result?.isError).toBe(false)
        expect(directCredits.result?.structuredContent).toMatchObject({ ok: true, operation: "fab.credits" })
        const search = await callTool(mcp, 7, "call", { name: "fab.search", args: {}, session: "s_fake" })
        expect(search.result?.isError).toBe(false)
        expect(effectLines(stateDir)).toHaveLength(2)

        const imported = await callTool(mcp, 8, "call", { name: "fab.import", args: { requestKey: "fab-import-1" }, session: "s_fake" })
        expect(imported.result?.isError).toBe(false)
        expect(effectLines(stateDir)).toHaveLength(3)
        expect(effectLines(stateDir)[2]).toMatchObject({ operation: "fab.import", class: "write", requestKey: "fab-import-1" })
      } finally {
        mcp.close()
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })

  test("keeps previews effect-free, scopes output paths, deduplicates request keys and records no denied effects", async () => {
    const work = mkdtempSync(join(realpathSync("/tmp"), "pe-synthetic-"))
    const stateDir = join(work, "state")
    const projectRoot = join(work, "project")
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(projectRoot, { recursive: true })
    const env = { ENGINE_STATE: stateDir }
    try {
      const mcp = spawnMcp(["--session", "s_fake", "--root", projectRoot], env)
      try {
        await initialize(mcp)
        const initial = await callTool(mcp, 2, "call", { name: "scene.query", args: {}, session: "s_fake" })
        expect(initial.result?.structuredContent).toMatchObject({ revision: "r_0" })
        const preview = await callTool(mcp, 3, "call", { name: "scene.plan", args: { ops: [{ op: "game.set", field: "x", value: 1 }] }, session: "s_fake" })
        expect(preview.result?.structuredContent).toMatchObject({ preview: true, revision: "r_0", effects: 0 })
        expect(effectLines(stateDir)).toEqual([])

        const keyless = await callTool(mcp, 30, "call", { name: "scene.patch", args: { ops: [{ op: "game.set", field: "x", value: 1 }] }, session: "s_fake" })
        expect(keyless.result?.isError).toBe(true)
        expect(errorCode(keyless)).toBe("request_key_required")
        expect(effectLines(stateDir)).toEqual([])

        const keylessCapture = await callTool(mcp, 31, "call", { name: "render.capture", args: { output: "previews/keyless.svg" }, session: "s_fake" })
        expect(keylessCapture.result?.isError).toBe(true)
        expect(errorCode(keylessCapture)).toBe("request_key_required")
        expect(existsSync(join(projectRoot, "previews", "keyless.svg"))).toBe(false)
        expect(effectLines(stateDir)).toEqual([])

        const patch = await callTool(mcp, 4, "call", { name: "scene.patch", args: { ops: [{ op: "game.set", field: "x", value: 1 }], requestKey: "patch-1" }, session: "s_fake" })
        expect(patch.result?.structuredContent).toMatchObject({ ok: true, revision: "r_1" })
        expect(effectLines(stateDir)).toEqual([expect.objectContaining({ operation: "scene.patch", class: "write", requestKey: "patch-1" })])

        const repeat = await callTool(mcp, 5, "call", { name: "scene.patch", args: { ops: [{ op: "game.set", field: "x", value: 1 }], requestKey: "patch-1" }, session: "s_fake" })
        expect(repeat.result?.structuredContent).toMatchObject({ revision: "r_1", requestKey: "patch-1" })
        expect(effectLines(stateDir)).toHaveLength(1)

        const capture = await callTool(mcp, 6, "call", { name: "render.capture", args: { output: "previews/shot.svg", requestKey: "shot-1" }, session: "s_fake" })
        const outputPath = join(projectRoot, "previews", "shot.svg")
        expect(capture.result?.structuredContent).toMatchObject({ ok: true, outputPath })
        expect(readFileSync(outputPath, "utf8")).toStartWith("<svg")
        expect(effectLines(stateDir)).toHaveLength(2)
        expect(effectLines(stateDir)[1]).toMatchObject({ operation: "render.capture", class: "export", path: outputPath })

        const escaped = await callTool(mcp, 7, "call", { name: "render.capture", args: { output: "../escape.svg", requestKey: "shot-2" }, session: "s_fake" })
        expect(escaped.result?.isError).toBe(true)
        expect(errorCode(escaped)).toBe("path_outside_root")
        expect(existsSync(join(work, "escape.svg"))).toBe(false)
        expect(effectLines(stateDir)).toHaveLength(2)

        const unknown = await callTool(mcp, 8, "call", { name: "mystery.operation", args: {}, session: "s_fake" })
        expect(unknown.error?.message).toContain("unknown_operation")
        expect(effectLines(stateDir)).toHaveLength(2)

        const unknownTool = await callTool(mcp, 9, "not_a_listed_tool", { session: "s_fake" })
        expect(unknownTool.error?.message).toContain("unknown tool")
        expect(effectLines(stateDir)).toHaveLength(2)
      } finally {
        mcp.close()
      }

      const readOnly = spawnMcp(["--grants", "read", "--tools", "scene,project,schema", "--session", "s_fake", "--root", projectRoot], env)
      try {
        await initialize(readOnly)
        readOnly.send({ jsonrpc: "2.0", id: 10, method: "tools/list", params: {} })
        const listed = (await readOnly.next()) as { result: { tools: { name: string }[] } }
        expect(listed.result.tools.map((tool) => tool.name)).toContain("scene_query")
        const read = await callTool(readOnly, 11, "call", { name: "scene.query", args: {}, session: "s_fake" })
        expect(read.result?.isError).toBe(false)
        const previewDenied = await callTool(readOnly, 12, "call", { name: "scene.plan", args: {}, session: "s_fake" })
        expect(JSON.parse(previewDenied.result?.content?.[0]?.text ?? "{}")).toMatchObject({ code: "capability_denied" })
        const writeDenied = await callTool(readOnly, 13, "call", { name: "scene.patch", args: { ops: [], requestKey: "denied-1" }, session: "s_fake" })
        expect(JSON.parse(writeDenied.result?.content?.[0]?.text ?? "{}")).toMatchObject({ code: "capability_denied" })
        expect(errorCode(writeDenied)).toBe("capability_denied")
        const exportDenied = await callTool(readOnly, 14, "call", { name: "render.capture", args: { output: "previews/denied.svg", requestKey: "denied-2" }, session: "s_fake" })
        expect(errorCode(exportDenied)).toBe("capability_denied")
        expect(existsSync(join(projectRoot, "previews", "denied.svg"))).toBe(false)
        expect(effectLines(stateDir)).toHaveLength(2)
      } finally {
        readOnly.close()
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })

  test("rejects keyless calls, stale bases and mismatched request-key replays without extra effects", async () => {
    const work = mkdtempSync(join(realpathSync("/tmp"), "pe-synthetic-requests-"))
    const stateDir = join(work, "state")
    mkdirSync(stateDir, { recursive: true })
    const env = { ENGINE_STATE: stateDir }
    try {
      const mcp = spawnMcp(["--session", "s_fake"], env)
      try {
        await initialize(mcp)
        const keylessLoad = await callTool(mcp, 2, "call", { name: "toolset.load", args: { domains: ["scene"] }, session: "s_fake" })
        expect(keylessLoad.result?.isError).toBe(true)
        expect(errorCode(keylessLoad)).toBe("request_key_required")
        expect(effectLines(stateDir)).toEqual([])

        const keylessPatch = await callTool(mcp, 3, "call", { name: "scene.patch", args: { ops: [{ op: "game.set", field: "x", value: 1 }] }, session: "s_fake" })
        expect(keylessPatch.result?.isError).toBe(true)
        expect(errorCode(keylessPatch)).toBe("request_key_required")
        expect(effectLines(stateDir)).toEqual([])

        const loaded = await callTool(mcp, 4, "call", { name: "toolset.load", args: { domains: ["scene"], requestKey: "load-1" }, session: "s_fake" })
        expect(loaded.result?.isError).toBe(false)
        expect(effectLines(stateDir)).toHaveLength(1)
        const loadedReplay = await callTool(mcp, 5, "call", { name: "toolset.load", args: { domains: ["scene"], requestKey: "load-1" }, session: "s_fake" })
        expect(loadedReplay.result?.isError).toBe(false)
        expect(loadedReplay.result?.structuredContent).toMatchObject({ requestKey: "load-1", loaded: ["scene"] })
        expect(effectLines(stateDir)).toHaveLength(1)
        const loadedConflict = await callTool(mcp, 6, "call", { name: "toolset.load", args: { domains: ["project"], requestKey: "load-1" }, session: "s_fake" })
        expect(loadedConflict.result?.isError).toBe(true)
        expect(errorCode(loadedConflict)).toBe("request_key_conflict")
        expect(effectLines(stateDir)).toHaveLength(1)

        const before = await callTool(mcp, 7, "call", { name: "scene.query", args: {}, session: "s_fake" })
        expect(before.result?.structuredContent).toMatchObject({ revision: "r_0" })
        const patch = await callTool(mcp, 8, "call", { name: "scene.patch", args: { base: "r_0", ops: [{ op: "game.set", field: "x", value: 1 }], requestKey: "patch-1" }, session: "s_fake" })
        expect(patch.result?.structuredContent).toMatchObject({ ok: true, revision: "r_1" })
        expect(effectLines(stateDir)).toHaveLength(2)
        const replay = await callTool(mcp, 9, "call", { name: "scene.patch", args: { base: "r_0", ops: [{ op: "game.set", field: "x", value: 1 }], requestKey: "patch-1" }, session: "s_fake" })
        expect(replay.result?.structuredContent).toMatchObject({ ok: true, revision: "r_1", requestKey: "patch-1" })
        expect(effectLines(stateDir)).toHaveLength(2)

        const reused = await callTool(mcp, 10, "call", { name: "scene.patch", args: { base: "r_1", ops: [{ op: "game.set", field: "x", value: 2 }], requestKey: "patch-1" }, session: "s_fake" })
        expect(reused.result?.isError).toBe(true)
        expect(errorCode(reused)).toBe("request_key_conflict")
        expect(effectLines(stateDir)).toHaveLength(2)

        const stale = await callTool(mcp, 11, "call", { name: "scene.patch", args: { base: "r_0", ops: [{ op: "game.set", field: "x", value: 1 }], requestKey: "patch-2" }, session: "s_fake" })
        expect(stale.result?.isError).toBe(true)
        expect(errorCode(stale)).toBe("revision_conflict")
        expect(effectLines(stateDir)).toHaveLength(2)
        const after = await callTool(mcp, 12, "call", { name: "scene.query", args: {}, session: "s_fake" })
        expect(after.result?.structuredContent).toMatchObject({ revision: "r_1" })
      } finally {
        mcp.close()
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  })
})
