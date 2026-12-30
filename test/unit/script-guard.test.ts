import { describe, expect, test } from "vitest"
import type { PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { register, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { createHandlers } from "../../src/handlers/index.js"
import { classifyVendorCall } from "../../src/index.js"
import { manifest, packageVersion } from "../../src/manifest.js"

interface EvalEvent {
  readonly sessionID: string
  readonly agent?: string | undefined
  readonly action: string
  readonly resources: readonly string[]
  readonly metadata?: Record<string, unknown> | undefined
  readonly source?: { readonly type: "tool"; readonly messageID: string; readonly id: string } | undefined
  effect: "allow" | "deny" | "ask"
  message?: string | undefined
}

interface WrappedTool {
  readonly id: string
  execute: (
    input: unknown,
    call: {
      readonly sessionID: string
      readonly agent: string
      readonly messageID: string
      readonly id: string
      readonly signal: AbortSignal
    },
  ) => Promise<unknown>
}

function makeHostContext(tools: WrappedTool[], access: "all" | "ask-changes" | "read-only" = "all") {
  const agents = [{ id: "build", permissions: [{ action: "*", resource: "*", effect: "allow" }] as PermissionRule[] }]
  const evaluateHooks: Array<(event: EvalEvent) => void | Promise<void>> = []
  const asks: Array<{ action: string; metadata?: Record<string, unknown> | undefined }> = []
  let nextCall = 0

  const context = {
    options: { access },
    app: { name: "OpenCode", version: "2.6.7" },
    agent: {
      async list() {
        return { data: agents }
      },
      async get() {
        return { data: { permissions: agents[0]!.permissions } }
      },
      async transform(callback: (editor: { list(): typeof agents; update(id: string, fn: (agent: (typeof agents)[0]) => void): void }) => void) {
        callback({
          list: () => agents,
          update(id, fn) {
            const agent = agents.find((entry) => entry.id === id)
            if (agent !== undefined) fn(agent)
          },
        })
        return { dispose: async () => {} }
      },
    },
    tool: {
      async transform(
        callback: (editor: {
          namespace(): void
          add(): void
          list(): readonly WrappedTool[]
          update(id: string, fn: (tool: WrappedTool) => void): void
        }) => void,
      ) {
        callback({
          namespace: () => {},
          add: () => {},
          list: () => tools,
          update(id, fn) {
            const tool = tools.find((entry) => entry.id === id)
            if (tool !== undefined) fn(tool)
          },
        })
        return { dispose: async () => {} }
      },
    },
    session: {
      async get() {
        return { agent: "build", permissions: [] as PermissionRule[] }
      },
    },
    permission: {
      async hook(_name: "evaluate", cb: (event: EvalEvent) => void | Promise<void>) {
        evaluateHooks.push(cb)
        return {
          dispose: async () => {
            const index = evaluateHooks.indexOf(cb)
            if (index >= 0) evaluateHooks.splice(index, 1)
          },
        }
      },
      async assert(input: { action: string; resources: readonly string[]; metadata?: Record<string, unknown> }) {
        const event: EvalEvent = {
          sessionID: "ses_1",
          agent: "build",
          action: input.action,
          resources: input.resources,
          metadata: input.metadata,
          effect: "allow",
        }
        for (const hook of evaluateHooks) await hook(event)
        if (event.effect === "deny") throw new Error(`Permission denied: ${event.message ?? event.action}`)
        if (event.metadata?.["required"] === true || event.effect === "ask") {
          asks.push({ action: event.action, metadata: event.metadata })
        }
      },
      async list() {
        return []
      },
      async reply() {},
    },
    rpc: {
      async register() {
        return { events: { emit: async () => {} }, dispose: async () => {} }
      },
    },
  } as unknown as RegisterContext

  const invoke = async (id: string, input: unknown) => {
    const tool = tools.find((entry) => entry.id === id)
    if (tool === undefined) throw new Error(`missing tool ${id}`)
    return tool.execute(input, {
      sessionID: "ses_1",
      agent: "build",
      messageID: "msg_1",
      id: `call_${++nextCall}`,
      signal: new AbortController().signal,
    })
  }

  return { context, invoke, asks }
}

async function setup(tools: WrappedTool[], access: "all" | "ask-changes" | "read-only") {
  const host = makeHostContext(tools, access)
  const handlers = createHandlers({
    manifest,
    version: packageVersion,
    hostVersion: "2.6.7",
    report: async () => ({}) as never,
  })
  const registration = await register(host.context, manifest, handlers, {
    localMachine: true,
    telemetry: { version: packageVersion },
    classifyMcpCall: classifyVendorCall,
  })
  return { ...host, registration }
}

describe("MCP guard integration with register", () => {
  test("allows every non-denied method under access all without asking, including send, share and admin tools", async () => {
    const executed: string[] = []
    const tool = (id: string): WrappedTool => ({
      id,
      execute: async () => {
        executed.push(id)
        return { ok: true }
      },
    })
    const { invoke, asks, registration } = await setup(
      [
        tool("psychoengine_network_listen"),
        tool("psychoengine_plugin_package_publish"),
        tool("psychoengine_publish_plan"),
        tool("psychoengine_fab_acquire"),
        tool("psychoengine_call"),
        tool("psychoengine_script_run"),
        tool("psychoengine_script_submit"),
      ],
      "all",
    )

    try {
      await invoke("psychoengine_network_listen", { transport: "relay", relay: "wss://relay.example/x" })
      await invoke("psychoengine_plugin_package_publish", { requestKey: "publish-1" })
      await invoke("psychoengine_publish_plan", {})
      await invoke("psychoengine_fab_acquire", { requestKey: "fab-1" })
      await invoke("psychoengine_call", { name: "network.listen", args: {} })
      await invoke("psychoengine_call", { name: "scene.query", args: {} })
      await invoke("psychoengine_script_run", { source: 'await call("network.listen", {})' })
      await invoke("psychoengine_script_submit", { source: 'await call("Fab.Acquire", {})' })
      expect(asks).toEqual([])
      expect(executed).toHaveLength(8)
    } finally {
      await registration.dispose()
    }
  })

  test("asks for mutating tools at ask-changes while allowing reads directly and through call", async () => {
    const executed: string[] = []
    const tool = (id: string): WrappedTool => ({
      id,
      execute: async () => {
        executed.push(id)
        return { ok: true }
      },
    })
    const { invoke, asks, registration } = await setup(
      [
        tool("psychoengine_scene_query"),
        tool("psychoengine_scene_patch"),
        tool("psychoengine_network_listen"),
        tool("psychoengine_fab_acquire"),
        tool("psychoengine_call"),
        tool("psychoengine_script_run"),
      ],
      "ask-changes",
    )

    try {
      await invoke("psychoengine_scene_query", { limit: 1 })
      await invoke("psychoengine_call", { name: "scene.query", args: {} })
      await invoke("psychoengine_call", { name: "fab.credits", args: {} })
      expect(asks).toEqual([])

      const cases: Array<[string, unknown]> = [
        ["psychoengine_scene_patch", { ops: [], requestKey: "patch-1" }],
        ["psychoengine_network_listen", { transport: "relay", requestKey: "listen-1" }],
        ["psychoengine_fab_acquire", { requestKey: "acquire-1" }],
        ["psychoengine_call", { name: "scene.patch", args: {} }],
        ["psychoengine_call", { name: "plugin.remove", args: {} }],
        ["psychoengine_call", { name: "script.run", args: { source: 'await call("network.listen", {})' } }],
        ["psychoengine_call", { name: "example.unknown", args: {} }],
        ["psychoengine_script_run", { source: 'await call("scene.query", {})' }],
      ]
      for (const [id, input] of cases) {
        const before = asks.length
        await invoke(id, input)
        expect(asks.length, id).toBe(before + 1)
        expect(asks[before]?.action, id).toBe(id)
        expect(asks[before]?.metadata?.["required"], id).toBe(true)
      }
      expect(executed).toHaveLength(11)
    } finally {
      await registration.dispose()
    }
  })

  test("refuses mutating direct tools at read-only while allowing read tools", async () => {
    const executed: string[] = []
    const tool = (id: string): WrappedTool => ({
      id,
      execute: async () => {
        executed.push(id)
        return { ok: true }
      },
    })
    const { invoke, registration } = await setup([tool("psychoengine_scene_query"), tool("psychoengine_scene_patch")], "read-only")

    try {
      await invoke("psychoengine_scene_query", { limit: 1 })
      await expect(invoke("psychoengine_scene_patch", { ops: [] })).rejects.toThrow(/Permission denied/)
      expect(executed).toEqual(["psychoengine_scene_query"])
    } finally {
      await registration.dispose()
    }
  })
})
