import "./isolate.js"
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { execFileSync, spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"
import { isAbsolute, join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { inflateSync } from "node:zlib"
import { Plugin, Skill } from "@opencode/plugin"
import { startHost } from "./harness.js"
import { liveInstallOrThrow, liveReady, localBrowserFixture } from "./live-install.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const work = realpathSync(mkdtempSync(join(repo, "test", ".packed-qualification-")))
const fakePe = join(repo, "test", "fixtures", "fake-pe.mjs")
const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as {
  version: string
  capabilities: { methods: Record<string, unknown> }
}
const expectedToolIds = Object.keys(pkg.capabilities.methods)
  .map((name) => `psychoengine_${name.startsWith("mcp:") ? name.slice(4) : name}`)
  .sort()
let packageDir = ""
let rendererSkillPath = ""

function hashTree(root: string, ignored: readonly string[] = []): Record<string, string> {
  const found: Record<string, string> = {}
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = join(directory, entry.name)
      const rel = relative(root, full).split(sep).join("/")
      if (ignored.some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`) || rel.startsWith(`${prefix}-`))) continue
      if (entry.isDirectory()) visit(full)
      else if (entry.isFile()) found[rel] = createHash("sha256").update(readFileSync(full)).digest("hex")
    }
  }
  visit(root)
  return found
}

function otherRenderer(): ReturnType<typeof Plugin.define> {
  return Plugin.define({
    id: "baku",
    async setup(ctx) {
      const skill = await ctx.skill.transform((editor) => {
        editor.add({
          id: Skill.ID.make("baku"),
          name: Skill.Name.make("baku"),
          description: "Use for offline physics and fluid bakes without a window.",
          path: rendererSkillPath as never,
          content: "# Offline renderer\nUse for offline physics and fluid bakes without a window.",
        })
      })
      const mcp = await ctx.mcp.transform((editor) => {
        editor.set("baku", {
          type: "local",
          command: [process.execPath, fakePe, "mcp", "--session", "s_fake"],
          environment: {},
        })
      })
      return async () => {
        await mcp.dispose().catch(() => undefined)
        await skill.dispose().catch(() => undefined)
      }
    },
  })
}

async function runner(host: Awaited<ReturnType<typeof startHost>>) {
  const context = async () => {
    const session = await host.client.sessions.create({ agent: "build", location: host.location })
    return {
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
  }
  return async (id: string, input: Record<string, unknown>) => {
    const tool = (await host.probe().tool.list()).find((entry) => entry.id === id)
    expect(tool, id).toBeDefined()
    try {
      const result = (await tool!.execute(input, (await context()) as never)) as { output?: unknown; content?: { text?: string }[] }
      return { ok: true as const, output: result?.output }
    } catch (error) {
      return { ok: false as const, message: error instanceof Error ? error.message : String(error) }
    }
  }
}

function operation(call: Awaited<ReturnType<typeof runner>>, name: string, session: string, args: Record<string, unknown>) {
  return call("psychoengine_call", { name, session, args })
}

type ToolAnswer = { readonly ok: true; readonly output: unknown } | { readonly ok: false; readonly message: string }

function success(answer: ToolAnswer, label: string): Record<string, unknown> {
  expect(answer.ok, answer.ok ? label : `${label}: ${answer.message}`).toBe(true)
  if (!answer.ok) throw new Error(`${label}: ${answer.message}`)
  const output = answer.output as Record<string, unknown>
  expect(output?.isError, label).not.toBe(true)
  return output
}

interface PngImage {
  readonly width: number
  readonly height: number
  readonly channels: number
  readonly pixels: Uint8Array
}

function decodePng(bytes: Buffer): PngImage {
  expect(bytes.subarray(0, 8).toString("hex"), "PNG signature").toBe("89504e470d0a1a0a")
  let position = 8
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  const chunks: Buffer[] = []
  while (position < bytes.length) {
    const length = bytes.readUInt32BE(position)
    const type = bytes.subarray(position + 4, position + 8).toString("ascii")
    const data = bytes.subarray(position + 8, position + 8 + length)
    position += 12 + length
    if (type === "IHDR") {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]!
      colorType = data[9]!
    } else if (type === "IDAT") {
      chunks.push(data)
    }
  }
  expect(bitDepth, "PNG bit depth").toBe(8)
  const channels = colorType === 2 ? 3 : colorType === 6 ? 4 : 0
  expect(channels, "PNG colour type").toBeGreaterThan(0)
  const raw = inflateSync(Buffer.concat(chunks))
  const stride = width * channels
  const pixels = new Uint8Array(stride * height)
  let previous = new Uint8Array(stride)
  let cursor = 0
  for (let y = 0; y < height; y += 1) {
    const filter = raw[cursor]!
    cursor += 1
    const line = new Uint8Array(stride)
    line.set(raw.subarray(cursor, cursor + stride))
    cursor += stride
    for (let i = 0; i < stride; i += 1) {
      const left = i >= channels ? line[i - channels]! : 0
      const up = previous[i]!
      const corner = i >= channels ? previous[i - channels]! : 0
      let add = 0
      if (filter === 1) add = left
      else if (filter === 2) add = up
      else if (filter === 3) add = Math.floor((left + up) / 2)
      else if (filter === 4) {
        const estimate = left + up - corner
        const da = Math.abs(estimate - left)
        const db = Math.abs(estimate - up)
        const dc = Math.abs(estimate - corner)
        add = da <= db && da <= dc ? left : db <= dc ? up : corner
      }
      line[i] = (line[i]! + add) & 255
    }
    pixels.set(line, y * stride)
    previous = line
  }
  return { width, height, channels, pixels }
}

function confinedPng(filePath: string, projectRoot: string, label: string) {
  const root = realpathSync(projectRoot)
  const actual = realpathSync(filePath)
  const inside = relative(root, actual)
  expect(inside !== "" && !inside.startsWith("..") && !isAbsolute(inside), `${label} confined to project`).toBe(true)
  expect(inside.startsWith(`${".engine"}${sep}${"films"}${sep}`), `${label} under films`).toBe(true)
  expect(inside.endsWith(`${sep}${"png"}${sep}000000.png`), `${label} still in film directory`).toBe(true)
  expect(statSync(actual).isFile(), `${label} regular file`).toBe(true)
  const bytes = readFileSync(actual)
  const digest = createHash("sha256").update(bytes).digest("hex")
  return { actual, digest, image: decodePng(bytes) }
}

function pixelAt(image: PngImage, x: number, y: number): [number, number, number] {
  const offset = (y * image.width + x) * image.channels
  return [image.pixels[offset]!, image.pixels[offset + 1]!, image.pixels[offset + 2]!]
}

function pixelDifference(first: PngImage, second: PngImage) {
  expect([second.width, second.height]).toEqual([first.width, first.height])
  let changed = 0
  let strong = 0
  for (let y = 0; y < first.height; y += 1) {
    for (let x = 0; x < first.width; x += 1) {
      const a = pixelAt(first, x, y)
      const b = pixelAt(second, x, y)
      if (a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2]) changed += 1
      if (Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2])) > 20) strong += 1
    }
  }
  return { changed, strong }
}

async function currentBuild(call: Awaited<ReturnType<typeof runner>>, session: string, requestKey: string): Promise<string> {
  const started = success(await operation(call, "build.create", session, { requestKey }), "build.create")
  const job = (started.job ?? started.id) as string
  expect(typeof job, "build job id").toBe("string")
  const waited = success(await operation(call, "job.wait", session, { job, timeoutMs: 120_000 }), "job.wait")
  expect(waited.state, "build job state").toBe("succeeded")
  const result = waited.result as { build?: unknown } | undefined
  const build = waited.build ?? result?.build
  expect(typeof build, "build id").toBe("string")
  return build as string
}

function filmStill(
  call: Awaited<ReturnType<typeof runner>>,
  session: string,
  build: string,
  requestKey: string,
): Promise<ToolAnswer> {
  return operation(call, "film.preview", session, {
    build,
    sequence: {
      version: 1,
      fps: [24, 1],
      aspect: [16, 9],
      shots: [{ id: "shot", range: [0, 1], camera: "camera" }],
    },
    frame: 0,
    width: 192,
    height: 108,
    requestKey,
  })
}

async function waitFor(check: () => Promise<boolean> | boolean, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return true
    await Bun.sleep(50)
  }
  return false
}

function createScene(install: { readonly pe: string; readonly home: string }, directory: string) {
  const state = join(directory, "state")
  const project = join(directory, "project")
  const browserCache = join(directory, "browser-cache")
  mkdirSync(state, { recursive: true })
  mkdirSync(project, { recursive: true })
  const env = { ...process.env, ENGINE_HOME: install.home, ENGINE_STATE: state, PSYCHOENGINE_BROWSER_CACHE: browserCache }
  const run = (args: string[]) => spawnSync(install.pe, args, { encoding: "utf8", env, timeout: 60_000 })
  const created = run(["project.create", "--path", project, "--template", "blank", "--key", "create-1"])
  expect(created.status, created.stderr).toBe(0)
  const opened = run(["session.open", "--project", project, "--key", "open-1"])
  expect(opened.status, opened.stderr).toBe(0)
  const session = (JSON.parse(opened.stdout) as { session: string }).session
  return { state, project, browserCache, env, session, run }
}

function rawMcpUnknownTool(pe: string, env: Record<string, string>, session: string): Record<string, unknown> {
  const wrapper = join(packageDir, "bin", "mcp.mjs")
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "qualification", version: "0.1" } } },
    { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "not_a_tabled_tool", arguments: { session } } },
  ]
  const result = spawnSync(process.execPath, [wrapper, pe, "mcp", "--session", session], {
    input: `${requests.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
    encoding: "utf8",
    env,
    timeout: 30_000,
  })
  const lines = result.stdout
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>)
  const answer = lines.find((line) => line.id === 2)
  expect(answer, result.stderr).toBeDefined()
  return answer!
}

interface RawMcpAnswer {
  readonly id?: number
  readonly result?: { readonly isError?: boolean; readonly structuredContent?: Record<string, unknown>; readonly content?: { readonly text?: string }[]; readonly tools?: { readonly name: string }[] }
}

function rawMcpReadOnly(pe: string, env: Record<string, string>, session: string, base: string) {
  const wrapper = join(packageDir, "bin", "mcp.mjs")
  const requests = [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "qualification", version: "0.1" } } },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "scene_query", arguments: { session, limit: 2 } } },
    {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "call",
        arguments: {
          name: "scene.patch",
          args: { base, ops: [{ op: "game.set", field: "environment.sunStrength", value: 1.5 }], requestKey: "denied-readonly-patch-1" },
          session,
        },
      },
    },
    {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "call",
        arguments: { name: "render.capture", args: { requestKey: "denied-readonly-shot-1", tick: 0, resolution: [160, 90] }, session },
      },
    },
  ]
  const result = spawnSync(process.execPath, [wrapper, pe, "mcp", "--grants", "read", "--tools", "scene,project,schema", "--session", session], {
    input: `${requests.map((entry) => JSON.stringify(entry)).join("\n")}\n`,
    encoding: "utf8",
    env,
    timeout: 30_000,
  })
  const lines = result.stdout
    .split(/\r?\n/)
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as RawMcpAnswer)
  const byId = (id: number) => {
    const answer = lines.find((line) => line.id === id)
    expect(answer, `${result.stderr} id ${id}`).toBeDefined()
    return answer!
  }
  return { listed: byId(2), read: byId(3), patch: byId(4), capture: byId(5) }
}

function refusalText(answer: RawMcpAnswer): string {
  const content = answer.result?.content?.map((part) => part.text ?? "").join("\n") ?? ""
  return `${content} ${JSON.stringify(answer)}`
}

beforeAll(() => {
  chmodSync(fakePe, 0o755)
  chmodSync(join(repo, "bin", "mcp.mjs"), 0o755)
  if (!existsSync(join(repo, "dist", "index.js"))) execFileSync(process.execPath, [join(repo, "scripts", "build.mjs")], { cwd: repo })
  const out = execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", work], { cwd: repo, encoding: "utf8" })
  const tarball = join(work, out.trim().split("\n").at(-1)!)
  const clean = join(work, "clean")
  mkdirSync(clean, { recursive: true })
  writeFileSync(join(clean, "package.json"), JSON.stringify({ name: "packed-qualification", private: true, version: "0.0.0" }))
  execFileSync("npm", ["install", "--ignore-scripts", "--offline", "--no-audit", "--no-fund", "--no-package-lock", tarball], {
    cwd: clean,
    encoding: "utf8",
    timeout: 60_000,
  })
  packageDir = join(clean, "node_modules", "@we-the-rebel-alliance", "psychoengine-plugin")
  rendererSkillPath = join(work, "other-renderer", "SKILL.md")
  mkdirSync(join(work, "other-renderer"), { recursive: true })
  writeFileSync(rendererSkillPath, "---\nname: baku\ndescription: Use for offline physics and fluid bakes without a window.\n---\n# Offline renderer\n")
})

afterAll(() => rmSync(work, { recursive: true, force: true }))

setDefaultTimeout(180_000)

describe("packed candidate qualification", () => {
  test("the installed tarball exposes the reviewed 320-method inventory and no wildcard row", async () => {
    expect(expectedToolIds).toHaveLength(320)
    expect(pkg.capabilities.methods["mcp:*"]).toBeUndefined()

    const defaultHost = await startHost({ packageDir, options: {}, toolCount: 10 })
    try {
      const tools = (await defaultHost.probe().tool.list()).filter((tool) => tool.options?.namespace === "psychoengine")
      expect(tools).toHaveLength(10)
      const report = await defaultHost.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) expect(report.output).toMatchObject({ version: pkg.version, tools: 10, unknownCount: 0, accessMode: "all" })
    } finally {
      await defaultHost.close()
    }

    const directHost = await startHost({ packageDir, options: { tools: "*" }, toolCount: 320 })
    try {
      const tools = (await directHost.probe().tool.list()).filter((tool) => tool.options?.namespace === "psychoengine")
      expect(tools.map((tool) => tool.id).sort()).toEqual(expectedToolIds)
      const report = await directHost.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) expect(report.output).toMatchObject({ tools: 320, unknownCount: 0 })
    } finally {
      await directHost.close()
    }
  })

  test("the packed host stays account-free and keeps the selected scene while another renderer is installed", async () => {
    const directory = join(work, "routing")
    mkdirSync(directory, { recursive: true })
    const state = join(directory, "state")
    const project = join(directory, "project")
    mkdirSync(state, { recursive: true })
    mkdirSync(project, { recursive: true })
    const host = await startHost({
      packageDir,
      options: { session: "s_fake", stateDir: state, projectRoot: project },
      extraPlugins: [otherRenderer()],
    })
    try {
      const connected = await waitFor(async () => {
        const { data } = await host.client.mcp.list({ location: host.location })
        return data.some((server) => server.name === "baku" && server.status.status === "connected")
      })
      expect(connected).toBe(true)

      const call = await runner(host)
      const status = await host.call("status", {})
      expect(status.ok).toBe(true)
      if (status.ok) expect(status.output).toMatchObject({ name: "psychoengine", state: "ready", accounts: [] })

      const skills = (await host.probe().skill.list()) as unknown as { data: { id: string; description: string }[] }
      expect(skills.data.map((skill) => skill.id)).toEqual(expect.arrayContaining(["psychoengine", "baku"]))
      expect(skills.data.find((skill) => skill.id === "baku")?.description).toContain("offline")
      expect(skills.data.find((skill) => skill.id === "psychoengine")?.description).toContain("use baku")

      const commands = (await host.probe().command.list()) as unknown as { data: { name: string }[] }
      expect(commands.data.map((command) => command.name)).not.toContain("baku-login")
      expect(commands.data.map((command) => command.name)).not.toContain("psychoengine-login")

      const tools = await host.probe().tool.list()
      expect(tools.some((tool) => tool.id === "baku_guide")).toBe(true)
      expect(tools.some((tool) => tool.id === "psychoengine_guide")).toBe(true)

      const patch = success(
        await operation(call, "scene.patch", "s_fake", { ops: [{ op: "game.set", field: "x", value: 1 }], requestKey: "route-patch-1" }),
        "scene.patch",
      )
      expect(patch.revision).toBe("r_1")
      const other = await call("baku_guide", {})
      expect(other.ok).toBe(true)
      const query = success(await operation(call, "scene.query", "s_fake", {}), "scene.query")
      expect(query.revision).toBe("r_1")
      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) expect(report.output).toMatchObject({ tools: 10, unknownCount: 0 })
    } finally {
      await host.close()
    }
  })

  test.skipIf(!liveReady)("the packed host over verified pe 0.2.2 covers inventory, wildcard, state readback, cancellation, restart and unknown tools", async () => {
    const install = liveInstallOrThrow()
    const directory = join(work, "live-scene")
    mkdirSync(directory, { recursive: true })
    const scene = createScene(install, directory)
    const options = {
      path: install.pe,
      verifyBinary: true,
      session: scene.session,
      stateDir: scene.state,
      projectRoot: scene.project,
      browserCacheDir: scene.browserCache,
    }
    const host = await startHost({ packageDir, options, toolCount: 10, extraPlugins: [otherRenderer()] })
    let revision = ""
    try {
      const connected = await waitFor(async () => {
        const { data } = await host.client.mcp.list({ location: host.location })
        return data.some((server) => server.name === "baku" && server.status.status === "connected")
      })
      expect(connected).toBe(true)
      const call = await runner(host)
      const status = await host.call("status", {})
      expect(status.ok).toBe(true)
      if (status.ok) expect(status.output).toMatchObject({ name: "psychoengine", accounts: [] })
      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) {
        expect(report.output).toMatchObject({
          state: "connected",
          binary: { verified: true, tested: true },
          tools: 10,
          unknownCount: 0,
        })
      }
      const skills = (await host.probe().skill.list()) as unknown as { data: { id: string }[] }
      expect(skills.data.map((skill) => skill.id)).toEqual(expect.arrayContaining(["psychoengine", "baku"]))

      for (const [tool, input, label] of [
        ["psychoengine_guide", {}, "default guide"],
        ["psychoengine_search", { query: "scene" }, "default search"],
        ["psychoengine_describe", { name: "scene.query" }, "default describe"],
        ["psychoengine_session_list", {}, "default session.list"],
        ["psychoengine_session_attach", { session: scene.session }, "default session.attach"],
      ] as const) {
        success(await call(tool, input as Record<string, unknown>), label)
      }
      for (const [name, args, label] of [
        ["capabilities", {}, "safe capabilities"],
        ["schema.list", {}, "safe schema.list"],
        ["toolset.list", {}, "safe toolset.list"],
        ["project.inspect", {}, "safe project.inspect"],
        ["project.validate", {}, "safe project.validate"],
        ["project.files", {}, "safe project.files"],
        ["job.list", {}, "safe job.list"],
      ] as const) {
        success(await operation(call, name, scene.session, args as Record<string, unknown>), label)
      }

      const initial = success(await operation(call, "scene.query", scene.session, { limit: 2 }), "initial query")
      expect(typeof initial.revision).toBe("string")
      const before = initial.revision as string
      const firstSnapshot = hashTree(scene.project, [".engine/journal.sqlite"])

      const ops = [
        { op: "game.set", field: "environment.sunStrength", value: 2.25 },
        { op: "game.set", field: "tickLimit", value: 30 },
        {
          op: "create",
          id: "restart-marker",
          at: [0, 3, 5],
          components: {
            Driver: {},
            Visual: { kind: "sphere", size: [3, 3, 3], color: "#F7AD48" },
          },
        },
      ]
      success(await operation(call, "scene.plan", scene.session, { base: before, ops }), "scene.plan")
      expect(
        success(await operation(call, "scene.query", scene.session, { limit: 2 }), "query after plan").revision,
      ).toBe(before)
      expect(hashTree(scene.project, [".engine/journal.sqlite"])).toEqual(firstSnapshot)

      const keyless = await operation(call, "scene.patch", scene.session, { base: before, ops })
      expect(keyless.ok).toBe(false)
      if (!keyless.ok) expect(keyless.message).toMatch(/request.?key/i)
      const afterKeyless = success(await operation(call, "scene.query", scene.session, { limit: 2 }), "query after keyless")
      expect(afterKeyless.revision).toBe(before)
      expect(hashTree(scene.project, [".engine/journal.sqlite"])).toEqual(firstSnapshot)

      const patch = success(
        await operation(call, "scene.patch", scene.session, { base: before, ops, requestKey: "qual-patch-1" }),
        "scene.patch",
      )
      expect(typeof patch.revision).toBe("string")
      revision = patch.revision as string
      expect(revision).not.toBe(before)
      const afterPatch = success(await operation(call, "scene.query", scene.session, { limit: 2 }), "query after patch")
      expect(afterPatch.revision).toBe(revision)
      const patchedState = success(await operation(call, "project.inspect", scene.session, {}), "inspect after patch")
      expect((patchedState.game as { environment?: { sunStrength?: unknown }; tickLimit?: unknown } | undefined)?.environment?.sunStrength).toBe(2.25)
      expect((patchedState.game as { tickLimit?: unknown } | undefined)?.tickLimit).toBe(30)
      const patchedMarker = success(
        await operation(call, "scene.query", scene.session, { id: "restart-marker" }),
        "marker after patch",
      )
      expect((patchedMarker.rows as unknown[] | undefined)?.length).toBeGreaterThan(0)
      const patchedSnapshot = hashTree(scene.project, [".engine/journal.sqlite"])

      const replay = success(
        await operation(call, "scene.patch", scene.session, { base: before, ops, requestKey: "qual-patch-1" }),
        "scene.patch replay",
      )
      expect(replay.revision).toBe(revision)
      expect(hashTree(scene.project, [".engine/journal.sqlite"])).toEqual(patchedSnapshot)
      const conflict = await operation(call, "scene.patch", scene.session, {
        base: revision,
        ops: [{ op: "game.set", field: "environment.sunStrength", value: 3.5 }],
        requestKey: "qual-patch-1",
      })
      expect(conflict.ok).toBe(false)
      if (!conflict.ok) expect(conflict.message).toMatch(/conflict|request.?key/i)
      const stale = await operation(call, "scene.patch", scene.session, {
        base: before,
        ops,
        requestKey: "qual-patch-2",
      })
      expect(stale.ok).toBe(false)
      if (!stale.ok) expect(stale.message).toMatch(/conflict|revision|base/i)
      expect(
        success(await operation(call, "scene.query", scene.session, { limit: 2 }), "query after conflicts").revision,
      ).toBe(revision)
      expect(hashTree(scene.project, [".engine/journal.sqlite"])).toEqual(patchedSnapshot)

      const readonly = rawMcpReadOnly(install.pe, scene.env, scene.session, revision)
      expect((readonly.listed.result?.tools ?? []).map((tool) => tool.name)).toContain("scene_query")
      expect(readonly.read.result?.isError).not.toBe(true)
      expect(readonly.read.result?.structuredContent?.revision).toBe(revision)
      for (const [label, answer] of [
        ["read-only scene.patch", readonly.patch],
        ["read-only render.capture", readonly.capture],
      ] as const) {
        expect(answer.result?.isError, label).toBe(true)
        expect(refusalText(answer), label).toContain("capability_denied")
      }
      expect(hashTree(scene.project, [".engine/journal.sqlite"])).toEqual(patchedSnapshot)
      const deniedPreviews = join(scene.project, ".engine", "previews")
      expect(existsSync(deniedPreviews) ? readdirSync(deniedPreviews).filter((entry) => entry.endsWith(".png")) : []).toEqual([])

      const other = await call("baku_guide", {})
      expect(other.ok).toBe(true)
      expect(
        success(await operation(call, "scene.query", scene.session, { limit: 2 }), "query after other renderer").revision,
      ).toBe(revision)
      expect(hashTree(scene.project, [".engine/journal.sqlite"])).toEqual(patchedSnapshot)

      const unknown = await operation(call, "unknown.operation", scene.session, {})
      expect(unknown.ok).toBe(false)
      if (!unknown.ok) expect(unknown.message).toMatch(/unknown|operation/i)
      expect(hashTree(scene.project, [".engine/journal.sqlite"])).toEqual(patchedSnapshot)
      const rawUnknown = rawMcpUnknownTool(install.pe, scene.env, scene.session)
      expect(JSON.stringify(rawUnknown)).toMatch(/unknown tool|unknown/i)
      expect(hashTree(scene.project, [".engine/journal.sqlite"])).toEqual(patchedSnapshot)

      const submitted = success(
        await operation(call, "script.submit", scene.session, {
          source: "while (true) {}",
          timeoutMs: 4000,
          maxSteps: 500_000_000,
          requestKey: "qual-cancel-job-1",
        }),
        "script.submit",
      )
      const job = (submitted.job ?? submitted.id) as string
      expect(typeof job).toBe("string")
      success(
        await operation(call, "job.cancel", scene.session, { job, requestKey: "qual-cancel-1" }),
        "job.cancel",
      )
      const cancelled = await waitFor(async () => {
        const status = await operation(call, "job.status", scene.session, { job })
        if (!status.ok) return false
        return (status.output as { state?: string }).state === "cancelled"
      }, 8_000)
      expect(cancelled).toBe(true)
      expect(hashTree(scene.project, [".engine/journal.sqlite"])).toEqual(patchedSnapshot)
      expect(
        success(await operation(call, "scene.query", scene.session, { limit: 2 }), "query after cancel").revision,
      ).toBe(revision)
    } finally {
      await host.close()
    }

    const restarted = await startHost({ packageDir, options, toolCount: 10 })
    try {
      const call = await runner(restarted)
      const afterRestart = success(await operation(call, "scene.query", scene.session, { limit: 2 }), "query after restart")
      expect(afterRestart.revision).toBe(revision)
      const restartedState = success(await operation(call, "project.inspect", scene.session, {}), "inspect after restart")
      expect(
        (restartedState.game as { environment?: { sunStrength?: unknown }; tickLimit?: unknown } | undefined)?.environment?.sunStrength,
      ).toBe(2.25)
      expect((restartedState.game as { tickLimit?: unknown } | undefined)?.tickLimit).toBe(30)
      const restartedMarker = success(
        await operation(call, "scene.query", scene.session, { id: "restart-marker" }),
        "marker after restart",
      )
      expect((restartedMarker.rows as unknown[] | undefined)?.length).toBeGreaterThan(0)
    } finally {
      await restarted.close()
    }

    const direct = await startHost({ packageDir, options: { ...options, tools: "*" }, toolCount: 320 })
    try {
      const tools = (await direct.probe().tool.list()).filter((tool) => tool.options?.namespace === "psychoengine")
      expect(tools.map((tool) => tool.id).sort()).toEqual(expectedToolIds)
      const call = await runner(direct)
      const answer = success(await call("psychoengine_scene_query", { session: scene.session, limit: 2 }), "direct scene.query")
      expect(answer.revision).toBe(revision)
      const report = await direct.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) expect(report.output).toMatchObject({ tools: 320, unknownCount: 0 })
    } finally {
      await direct.close()
    }
    rmSync(directory, { recursive: true, force: true })
  })

  test.skipIf(!liveReady || localBrowserFixture() === undefined)(
    "the packed host renders a tiny original silent synthetic scene through the local browser fixture",
    async () => {
      const install = liveInstallOrThrow()
      const directory = join(work, "live-browser")
      mkdirSync(directory, { recursive: true })
      const scene = createScene(install, directory)
      const options = {
        path: install.pe,
        verifyBinary: true,
        session: scene.session,
        stateDir: scene.state,
        projectRoot: scene.project,
        browserCacheDir: scene.browserCache,
      }
      const host = await startHost({ packageDir, options, toolCount: 10 })
      let call: Awaited<ReturnType<typeof runner>> | undefined
      try {
        call = await runner(host)
        const report = await host.call("report", {})
        expect(report.ok).toBe(true)
        if (report.ok) expect(report.output).toMatchObject({ state: "connected", browser: { available: true, ready: true } })
        const before = success(await operation(call, "scene.query", scene.session, { limit: 2 }), "scene before capture")
        expect(typeof before.revision).toBe("string")
        const filmRoot = join(scene.project, ".engine", "films")
        expect(
          existsSync(filmRoot) ? readdirSync(filmRoot, { recursive: true }).filter((entry) => String(entry).endsWith(".png")) : [],
        ).toEqual([])

        const firstBuild = await currentBuild(call, scene.session, "qual-browser-build-1")
        const first = success(await filmStill(call, scene.session, firstBuild, "qual-film-1"), "film.preview before")
        expect(first).toMatchObject({ width: 192, height: 108, range: [0, 1], fps: [24, 1], build: firstBuild, revision: before.revision })
        const firstPath = first.imagePath as string
        expect(typeof firstPath, "first image path").toBe("string")
        const firstPng = confinedPng(firstPath, scene.project, "first film preview")
        expect([firstPng.image.width, firstPng.image.height]).toEqual([192, 108])

        const revision = success(
          await operation(call, "scene.patch", scene.session, {
            base: before.revision,
            ops: [
              {
                op: "create",
                id: "synthetic-marker",
                at: [0, 3, 5],
                components: {
                  Driver: {},
                  Visual: { kind: "sphere", size: [3, 3, 3], color: "#F7AD48" },
                },
              },
            ],
            requestKey: "qual-browser-patch-1",
          }),
          "scene.patch in browser scene",
        ).revision as string
        expect(revision).not.toBe(before.revision)
        const markerQuery = success(
          await operation(call, "scene.query", scene.session, { id: "synthetic-marker" }),
          "marker readback after patch",
        )
        const markerRows = markerQuery.rows as { id?: string }[] | undefined
        expect(markerRows?.some((row) => row.id === "synthetic-marker"), "marker row id").toBe(true)
        expect(
          success(await operation(call, "scene.query", scene.session, { limit: 2 }), "scene after patch").revision,
        ).toBe(revision)

        const secondBuild = await currentBuild(call, scene.session, "qual-browser-build-2")
        expect(secondBuild).not.toBe(firstBuild)
        const second = success(await filmStill(call, scene.session, secondBuild, "qual-film-2"), "film.preview after")
        expect(second).toMatchObject({ width: 192, height: 108, range: [0, 1], fps: [24, 1], build: secondBuild, revision })
        const secondPath = second.imagePath as string
        expect(typeof secondPath, "second image path").toBe("string")
        expect(secondPath).not.toBe(firstPath)
        const secondPng = confinedPng(secondPath, scene.project, "second film preview")
        expect([secondPng.image.width, secondPng.image.height]).toEqual([192, 108])
        expect(secondPng.digest, "second PNG digest").not.toBe(firstPng.digest)
        expect(confinedPng(firstPath, scene.project, "first film preview after second").digest, "first PNG retained").toBe(firstPng.digest)
        expect(confinedPng(secondPath, scene.project, "second film preview stable").digest, "second PNG stable").toBe(secondPng.digest)

        const difference = pixelDifference(firstPng.image, secondPng.image)
        expect(difference.changed, "changed pixels when marker renders").toBeGreaterThan(1000)
        expect(difference.strong, "strong pixel changes when marker renders").toBeGreaterThan(200)
        const firstCenter = pixelAt(firstPng.image, 96, 54)
        const secondCenter = pixelAt(secondPng.image, 96, 54)
        expect(secondCenter, "marker centre pixel").not.toEqual(firstCenter)
        expect(secondCenter[0], "marker centre warm red").toBeGreaterThan(secondCenter[1])
        expect(secondCenter[0], "marker centre warm over blue").toBeGreaterThan(secondCenter[2] + 20)

        expect(
          success(await operation(call, "scene.query", scene.session, { limit: 2 }), "scene after second capture").revision,
        ).toBe(revision)
        const markerAfter = success(
          await operation(call, "scene.query", scene.session, { id: "synthetic-marker" }),
          "marker readback after captures",
        )
        expect((markerAfter.rows as { id?: string }[] | undefined)?.some((row) => row.id === "synthetic-marker")).toBe(true)
        expect(confinedPng(firstPath, scene.project, "first PNG final").digest).toBe(firstPng.digest)
        expect(confinedPng(secondPath, scene.project, "second PNG final").digest).toBe(secondPng.digest)
      } finally {
        await host.close()
      }
      rmSync(directory, { recursive: true, force: true })
    },
  )
})
