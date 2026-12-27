import { describe, expect, test } from "vitest"
import type { PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { register, type RegisterContext } from "@we-the-rebel-alliance/plugin-contract/register"
import { createHandlers } from "../../src/handlers/index.js"
import { annotateScriptReason, classifyVendorCall } from "../../src/index.js"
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

describe("MCP guard integration with register", () => {
  test("forces a question for network_listen, send/share via call, and scripts referencing network. or send/share", async () => {
    const executed: string[] = []
    const tool = (id: string): WrappedTool => ({
      id,
      execute: async () => {
        executed.push(id)
        return { ok: true }
      },
    })
    const { context, invoke, asks } = makeHostContext([
      tool("psychoengine_network_listen"),
      tool("psychoengine_plugin_package_publish"),
      tool("psychoengine_publish_plan"),
      tool("psychoengine_fab_acquire"),
      tool("psychoengine_call"),
      tool("psychoengine_script_run"),
      tool("psychoengine_script_submit"),
    ])

    const handlers = createHandlers({
      manifest,
      version: packageVersion,
      hostVersion: "2.6.7",
      report: async () => ({}) as never,
    })
    const registration = await register(context, manifest, handlers, {
      localMachine: true,
      telemetry: { version: packageVersion },
      classifyMcpCall: classifyVendorCall,
    })

    const reasonHook = await context.permission.hook("evaluate", annotateScriptReason)

    try {
      // Direct network_listen forces a fresh question even under allow *.
      await invoke("psychoengine_network_listen", { transport: "relay", relay: "wss://relay.example/x" })
      expect(asks.length).toBe(1)
      expect(asks[0]?.action).toBe("psychoengine_network_listen")
      expect(asks[0]?.metadata?.["required"]).toBe(true)

      // send/share operations through call all force a fresh question.
      for (const name of ["network.listen", "plugin.package.publish", "publish.plan", "fab.acquire"]) {
        const before = asks.length
        await invoke("psychoengine_call", { name, args: {} })
        expect(asks.length, name).toBe(before + 1)
        expect(asks[before]?.action, name).toBe("psychoengine_call")
        expect(asks[before]?.metadata?.["required"], name).toBe(true)
      }

      // Ordinary scene.query via call follows allow * (0 questions).
      const beforeReadCall = asks.length
      await invoke("psychoengine_call", { name: "scene.query", args: {} })
      expect(asks.length).toBe(beforeReadCall)

      // Plain script_run still forces a fresh question because script_run is class admin.
      const beforePlainScript = asks.length
      await invoke("psychoengine_script_run", { source: 'await call("scene.query", {})' })
      expect(asks.length).toBe(beforePlainScript + 1)
      expect(asks[beforePlainScript]?.action).toBe("psychoengine_script_run")
      expect(asks[beforePlainScript]?.metadata?.["required"]).toBe(true)

      // Script referencing network. (upper/lower case) forces a fresh question and explains why.
      const beforeNetScript = asks.length
      await invoke("psychoengine_script_run", { source: 'await call("Network.Listen", { transport: "relay" })' })
      expect(asks.length).toBe(beforeNetScript + 1)
      expect(asks[beforeNetScript]?.action).toBe("psychoengine_script_run")
      expect(asks[beforeNetScript]?.metadata?.["required"]).toBe(true)
      expect(String((asks[beforeNetScript]?.metadata?.["input"] as Record<string, unknown>)?.["reason"])).toContain("network.")

      // Script submit referencing a share op forces a fresh question and explains why.
      const beforeSubmitScript = asks.length
      await invoke("psychoengine_script_submit", { source: 'await call("FAB.ACQUIRE", {})' })
      expect(asks.length).toBe(beforeSubmitScript + 1)
      expect(asks[beforeSubmitScript]?.action).toBe("psychoengine_script_submit")
      expect(asks[beforeSubmitScript]?.metadata?.["required"]).toBe(true)
      expect(String((asks[beforeSubmitScript]?.metadata?.["input"] as Record<string, unknown>)?.["reason"])).toContain("fab.acquire")

      // Long script (>160 chars) referencing network. past the summary cap still forces a question with the reason.
      const beforeLongScript = asks.length
      await invoke("psychoengine_script_run", {
        source: `${"// padding comment line\n".repeat(12)}await call("network.listen", { transport: "relay" })`,
      })
      expect(asks.length).toBe(beforeLongScript + 1)
      expect(asks[beforeLongScript]?.action).toBe("psychoengine_script_run")
      expect(asks[beforeLongScript]?.metadata?.["required"]).toBe(true)
      expect(String((asks[beforeLongScript]?.metadata?.["input"] as Record<string, unknown>)?.["reason"])).toContain("network.")

      expect(executed.length).toBe(10)
    } finally {
      await reasonHook.dispose()
      await registration.dispose()
    }
  })

  test("classifies known read operations through call as read while keeping unknown, sensitive, and mutating calls strict", async () => {
    expect(classifyVendorCall("call", { name: "scene.query", args: {} })).toEqual({ class: "read" })
    expect(classifyVendorCall("call", { name: "FAB.CREDITS", args: {} })).toEqual({ class: "read" })
    expect(classifyVendorCall("call", { name: "example.unknown", args: {} })).toBeUndefined()
    expect(classifyVendorCall("call", { args: {} })).toBeUndefined()
    expect(classifyVendorCall("call", null)).toBeUndefined()
    expect(classifyVendorCall("call", { name: "script.run", args: { source: 'await call("scene.query", {})' } })).toEqual({
      class: "admin",
    })
    expect(classifyVendorCall("call", { name: "script.run", args: { source: 'await call("network.listen", {})' } })).toEqual({
      class: "share",
      forced: true,
    })
    expect(classifyVendorCall("call", { name: "script.submit", args: { source: 'await call("fab.acquire", {})' } })).toEqual({
      class: "share",
      forced: true,
    })
    expect(classifyVendorCall("call", { name: "scene.patch", args: {} })).toEqual({ class: "write" })
    expect(classifyVendorCall("call", { name: "plugin.remove", args: {} })).toEqual({ class: "delete" })

    const executed: string[] = []
    const { context, invoke, asks } = makeHostContext(
      [
        {
          id: "psychoengine_call",
          execute: async () => {
            executed.push("psychoengine_call")
            return { ok: true }
          },
        },
      ],
      "ask-changes",
    )

    const handlers = createHandlers({
      manifest,
      version: packageVersion,
      hostVersion: "2.6.7",
      report: async () => ({}) as never,
    })
    const registration = await register(context, manifest, handlers, {
      localMachine: true,
      telemetry: { version: packageVersion },
      classifyMcpCall: classifyVendorCall,
    })

    try {
      await invoke("psychoengine_call", { name: "scene.query", args: {} })
      await invoke("psychoengine_call", { name: "fab.credits", args: {} })
      expect(asks.length).toBe(0)

      for (const input of [
        { name: "example.unknown", args: {} },
        { name: "script.run", args: { source: 'await call("network.listen", {})' } },
        { name: "script.run", args: { source: 'await call("scene.query", {})' } },
        { name: "scene.patch", args: {} },
        { name: "plugin.remove", args: {} },
      ]) {
        const before = asks.length
        await invoke("psychoengine_call", input)
        expect(asks.length, String(input.name)).toBe(before + 1)
        expect(asks[before]?.action, String(input.name)).toBe("psychoengine_call")
        expect(asks[before]?.metadata?.["required"], String(input.name)).toBe(true)
      }

      expect(executed.length).toBe(7)
    } finally {
      await registration.dispose()
    }
  })
})
