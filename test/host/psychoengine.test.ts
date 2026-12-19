import "./isolate.js"
import { describe, expect, setDefaultTimeout, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { evaluate } from "@we-the-rebel-alliance/plugin-contract/access"
import { startHost } from "./harness.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const liveFixture = JSON.parse(readFileSync(join(repo, "test", "fixtures", "live-tools.json"), "utf8")) as { default: string[]; tools: { name: string }[] }
const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { version: string }

setDefaultTimeout(120_000)

type Agents = { data: { id: string; permissions: { action: string; resource: string; effect: string }[] }[] }

describe("psychoengine-plugin in OpenCode 2.6.4", () => {
  test("registers the 8 default MCP tools alongside status and report, plus the skill and four commands", async () => {
    const host = await startHost()
    try {
      const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "psychoengine")
      expect(tools.find((t) => t.id === "psychoengine_status")?.options?.permission).toBe("psychoengine.status")
      expect(tools.find((t) => t.id === "psychoengine_report")?.options?.permission).toBe("psychoengine.report")
      for (const name of liveFixture.default) {
        expect(tools.some((t) => t.id === `psychoengine_${name}`), name).toBe(true)
      }
      expect(tools).toHaveLength(10)

      const skills = (await host.probe().skill.list()) as unknown as { data: { id: string }[] }
      expect(skills.data.map((s) => s.id)).toContain("psychoengine")

      const commands = (await host.probe().command.list()) as unknown as { data: { name: string }[] }
      for (const cmd of ["psychoengine-status", "psychoengine-doctor", "psychoengine-install", "psychoengine-browser-install"]) {
        expect(commands.data.map((c) => c.name)).toContain(cmd)
      }

      const status = await host.call("status", {})
      expect(status.ok).toBe(true)
      if (status.ok) expect(status.output).toMatchObject({ name: "psychoengine", version: pkg.version, state: "ready", accounts: [] })

      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) {
        expect(report.output).toMatchObject({
          version: pkg.version,
          state: "connected",
          tools: 10,
          unknownCount: 0,
          accessMode: "all",
          doctor: { ready: true, inventory: { verified: true }, player: { ready: true }, skillReady: true },
          browser: { available: true, ready: true, webgpu: { available: true } },
        })
        expect((report.output as { nextStep: string }).nextStep).toBe("Nothing to do.")
      }
    } finally {
      await host.close()
    }
  })

  test("allows everything at access all, including the call dispatcher and dynamic package tools", async () => {
    const host = await startHost({ options: { session: "s_pkg" } })
    try {
      const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "psychoengine")
      expect(tools.some((t) => t.id === "psychoengine_pkg_score_step")).toBe(true)
      const agents = (await host.probe().agent.list()) as unknown as Agents
      for (const agent of agents.data) {
        if (evaluate(agent.permissions as never, "*", "*") === "deny") continue
        expect(evaluate(agent.permissions as never, "psychoengine.status", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_call", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_script_run", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_pkg_score_step", "*")).toBe("allow")
      }
      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) expect(report.output).toMatchObject({ tools: 11, unknownCount: 0 })
    } finally {
      await host.close()
    }
  })

  test("asks before changes at ask-changes across reads, writes, exports, deletes and admin", async () => {
    const host = await startHost({ options: { access: "ask-changes" } })
    try {
      const agents = (await host.probe().agent.list()) as unknown as Agents
      for (const agent of agents.data) {
        if (evaluate(agent.permissions as never, "*", "*") === "deny") continue
        expect(evaluate(agent.permissions as never, "psychoengine.status", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine.report", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_guide", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_search", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_describe", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_session_list", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_session_attach", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_call", "*")).toBe("ask")
        expect(evaluate(agent.permissions as never, "psychoengine_script_run", "*")).toBe("ask")
        expect(evaluate(agent.permissions as never, "psychoengine_session_open", "*")).toBe("ask")
        expect(evaluate(agent.permissions as never, "psychoengine_scene_patch", "*")).toBe("ask")
        expect(evaluate(agent.permissions as never, "psychoengine_render_capture", "*")).toBe("ask")
        expect(evaluate(agent.permissions as never, "psychoengine_session_close", "*")).toBe("ask")
        expect(evaluate(agent.permissions as never, "psychoengine_plugin_package_publish", "*")).toBe("ask")
        expect(evaluate(agent.permissions as never, "psychoengine_native_run", "*")).toBe("ask")
        expect(evaluate(agent.permissions as never, "psychoengine_dynamic_package_tool", "*")).toBe("ask")
      }
    } finally {
      await host.close()
    }
  })

  test("enforces read-only access, lists curated direct tools and denies call, scripts and changes", async () => {
    const host = await startHost({ options: { access: "read-only", session: "s_test" } })
    try {
      const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "psychoengine")
      for (const name of ["scene_query", "scene_plan", "scene_patch", "scene_generate", "project_inspect", "project_validate", "project_files", "project_create", "schema_list", "schema_describe"]) {
        expect(tools.some((t) => t.id === `psychoengine_${name}`), name).toBe(true)
      }
      expect(tools).toHaveLength(20)

      const agents = (await host.probe().agent.list()) as unknown as Agents
      for (const agent of agents.data) {
        if (evaluate(agent.permissions as never, "*", "*") === "deny") continue
        expect(evaluate(agent.permissions as never, "psychoengine.status", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine.report", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_guide", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_search", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_describe", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_session_list", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_session_attach", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_scene_query", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_scene_plan", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_project_inspect", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_project_validate", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_schema_list", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_call", "*")).toBe("deny")
        expect(evaluate(agent.permissions as never, "psychoengine_script_run", "*")).toBe("deny")
        expect(evaluate(agent.permissions as never, "psychoengine_session_open", "*")).toBe("deny")
        expect(evaluate(agent.permissions as never, "psychoengine_scene_patch", "*")).toBe("deny")
        expect(evaluate(agent.permissions as never, "psychoengine_scene_generate", "*")).toBe("deny")
        expect(evaluate(agent.permissions as never, "psychoengine_project_create", "*")).toBe("deny")
        expect(evaluate(agent.permissions as never, "psychoengine_render_capture", "*")).toBe("deny")
        expect(evaluate(agent.permissions as never, "psychoengine_view_diagnose", "*")).toBe("deny")
        expect(evaluate(agent.permissions as never, "psychoengine_session_close", "*")).toBe("deny")
        expect(evaluate(agent.permissions as never, "psychoengine_plugin_remove", "*")).toBe("deny")
        expect(evaluate(agent.permissions as never, "psychoengine_plugin_package_publish", "*")).toBe("deny")
        expect(evaluate(agent.permissions as never, "psychoengine_pkg_score_step", "*")).toBe("deny")
      }

      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) {
        expect(report.output).toMatchObject({ state: "connected", tools: 20, unknownCount: 0, accessMode: "read-only" })
        const counts = (report.output as { access: { run: number; ask: number; off: number } }).access
        expect(counts.run).toBe(176)
        expect(counts.ask).toBe(0)
        expect(counts.off).toBe(142)
      }
    } finally {
      await host.close()
    }
  })

  test("honours the tools option under read-only and keeps package tools classified", async () => {
    const host = await startHost({ options: { access: "read-only", tools: "scene", session: "s_pkg" } })
    try {
      const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "psychoengine")
      expect(tools.some((t) => t.id === "psychoengine_scene_query")).toBe(true)
      expect(tools.some((t) => t.id === "psychoengine_project_inspect")).toBe(false)
      expect(tools.some((t) => t.id === "psychoengine_pkg_score_step")).toBe(true)
      expect(tools).toHaveLength(15)

      const agents = (await host.probe().agent.list()) as unknown as Agents
      for (const agent of agents.data) {
        if (evaluate(agent.permissions as never, "*", "*") === "deny") continue
        expect(evaluate(agent.permissions as never, "psychoengine_scene_query", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_pkg_score_step", "*")).toBe("deny")
      }
      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) expect(report.output).toMatchObject({ tools: 15, unknownCount: 0 })
    } finally {
      await host.close()
    }
  })

  test("flags non-psychoengine mcp.servers.psychoengine config as conflict without masking plugin methods", async () => {
    const host = await startHost({
      config: { mcp: { servers: { psychoengine: { type: "local", command: ["node", "unrelated-server.js"] } } } },
      expectTools: false,
    })
    try {
      const deadline = Date.now() + 30_000
      while (Date.now() < deadline) {
        const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "psychoengine")
        if (tools.length === 2) break
        await Bun.sleep(50)
      }
      const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "psychoengine")
      expect(tools.map((t) => t.id).sort()).toEqual(["psychoengine_report", "psychoengine_status"])
      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) expect((report.output as { state: string }).state).toBe("conflict")
    } finally {
      await host.close()
    }
  })
})
