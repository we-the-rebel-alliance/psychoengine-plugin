import { ROOT as root } from "./isolate.js"
import { chmodSync, mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { OpenCodeClient } from "@opencode/client"
import { Plugin } from "@opencode/plugin"
import plugin from "../../src/index.js"

type Client = Omit<OpenCodeClient, "plugin"> & {
  readonly sessions: OpenCodeClient["session"]
  readonly plugin: ((plugin: Plugin.Plugin) => Promise<void>) & OpenCodeClient["plugin"]
  readonly close: () => Promise<void>
}

const repo = fileURLToPath(new URL("../../", import.meta.url))
const SDK = join(repo, "node_modules", "@opencode", "sdk")
const HOST_VERSION = (JSON.parse(readFileSync(join(SDK, "package.json"), "utf8")) as { version: string }).version
const fakePath = join(repo, "test", "fixtures", "fake-pe.mjs")
chmodSync(fakePath, 0o755)
chmodSync(join(repo, "bin", "mcp.mjs"), 0o755)

let hosts = 0

export async function startHost(
  input: {
    readonly options?: Record<string, unknown>
    readonly config?: Record<string, unknown>
    readonly expectTools?: boolean
    readonly packageDir?: string
    readonly extraPlugins?: readonly unknown[]
    readonly toolCount?: number
  } = {},
) {
  const base = join(root, `host-${++hosts}`)
  const work = join(base, "work")
  mkdirSync(work, { recursive: true })
  const loaded =
    input.packageDir === undefined
      ? plugin
      : ((await import(pathToFileURL(join(input.packageDir, "dist", "index.js")).href)) as { default: typeof plugin }).default
  const withOptions = Plugin.define({
    id: loaded.id,
    setup: (ctx) =>
      loaded.setup({
        ...ctx,
        options: { path: fakePath, verifyBinary: false, ...(input.options ?? {}) },
      } as never),
  })
  const probes = new Map<string, Plugin.Context>()
  const probe = Plugin.define({ id: "psychoengine.host-test.probe", setup: (ctx) => void probes.set(ctx.location.directory, ctx) })

  const { OpenCode } = (await import(pathToFileURL(join(SDK, "dist", "index.js")).href)) as typeof import("@opencode/sdk")
  const client: Client = await OpenCode.create({
    plugins: [withOptions, probe, ...((input.extraPlugins ?? []) as never[])],
    app: { version: HOST_VERSION },
    config: { content: JSON.stringify(input.config ?? {}), directory: join(base, "config"), project: false, claude: false },
    database: { path: join(base, "opencode.db") },
    models: { fetch: false },
    fs: { filewatcher: false },
    log: { level: "error" },
  })
  const location = { directory: work }
  const host = {
    client,
    location,
    probe: () => {
      const ctx = probes.get(work)
      if (!ctx) throw new Error("the probe plugin has not loaded")
      return ctx
    },
    async call(method: string, args: Record<string, unknown>) {
      const sessionID = (await client.sessions.create({ agent: "build", location })).id
      try {
        const answer = (await client.rpc.call({ rpcID: "psychoengine", method, input: { sessionID, input: args as never }, location })) as { output?: unknown } | undefined
        return { ok: true as const, output: answer?.output }
      } catch (cause) {
        const error = cause as { type?: string; message?: string; data?: { code?: string } }
        return { ok: false as const, code: error.data?.code ?? error.type ?? "UNAVAILABLE", message: error.message ?? String(cause) }
      }
    },
    async close() {
      await client.close()
    },
  }
  try {
    const deadline = Date.now() + 60_000
    while (Date.now() < deadline) {
      const { data: plugins } = await client.plugin.list({ location })
      const state = plugins.find((entry) => entry.id === plugin.id)?.state
      if (state?.status === "failed") throw new Error(`PsychoEngine plugin failed: ${state.error}`)
      if (state?.status === "active" && probes.has(work)) {
        if (input.expectTools === false) break
        const { data: servers } = await client.mcp.list({ location })
        const connected = servers.some((s) => s.name === "psychoengine" && s.status.status === "connected")
        if (connected) {
          const listed = await probes.get(work)!.tool.list()
          const namespace = listed.filter((t) => t.options?.namespace === "psychoengine")
          if (
            listed.some((t) => t.id === "psychoengine_guide") &&
            (input.toolCount === undefined || namespace.length >= input.toolCount)
          ) {
            break
          }
        }
      }
      await Bun.sleep(50)
    }
  } catch (error) {
    await host.close().catch(() => {})
    throw error
  }
  return host
}
