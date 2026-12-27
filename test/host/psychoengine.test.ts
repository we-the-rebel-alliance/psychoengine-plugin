import "./isolate.js"
import { describe, expect, setDefaultTimeout, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { evaluate } from "@we-the-rebel-alliance/plugin-contract/access"
import { agentBlocked, type Agents, expectAgentRules, expectReadonlyAgentRules } from "./agents.js"
import { startHost } from "./harness.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const liveFixture = JSON.parse(readFileSync(join(repo, "test", "fixtures", "live-tools.json"), "utf8")) as { default: string[]; tools: { name: string }[] }
const pkg = JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as {
  version: string
  capabilities: { accounts?: unknown }
}

setDefaultTimeout(120_000)

describe("psychoengine-plugin in the embedded OpenCode 2.6.7 host", () => {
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
          access: { run: 176, ask: 142, off: 0 },
          doctor: { ready: true, inventory: { verified: true }, player: { ready: true }, skillReady: true },
          browser: { available: true, ready: true, webgpu: { available: true } },
        })
        expect((report.output as { nextStep: string }).nextStep).toBe("Nothing to do.")
      }
    } finally {
      await host.close()
    }
  })

  test("follows local rules for write and export, forces send, share, delete and admin at access all", async () => {
    const host = await startHost({ options: { session: "s_pkg" } })
    try {
      const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "psychoengine")
      expect(tools.some((t) => t.id === "psychoengine_pkg_score_step")).toBe(true)
      const agents = (await host.probe().agent.list()) as unknown as Agents
      const expected: Record<string, "allow" | "ask" | "deny"> = {}
      for (const action of ["psychoengine.status", "psychoengine.report", "psychoengine_guide", "psychoengine_search", "psychoengine_describe", "psychoengine_session_list", "psychoengine_session_attach", "psychoengine_scene_query", "psychoengine_scene_plan", "psychoengine_project_validate", "psychoengine_film_preflight", "psychoengine_view_compare", "psychoengine_fab_credits", "psychoengine_fab_inspect", "psychoengine_fab_search", "psychoengine_session_open", "psychoengine_scene_patch", "psychoengine_render_capture", "psychoengine_export_web", "psychoengine_toolset_load", "psychoengine_fab_import"]) expected[action] = "allow"
      for (const action of ["psychoengine_plugin_package_publish", "psychoengine_publish_plan", "psychoengine_fab_acquire", "psychoengine_network_listen", "psychoengine_session_close", "psychoengine_plugin_remove", "psychoengine_script_run", "psychoengine_script_submit", "psychoengine_native_run", "psychoengine_call"]) expected[action] = "ask"
      expectAgentRules(agents, expected)
      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) {
        expect(report.output).toMatchObject({ tools: 11, unknownCount: 1, unknownTools: ["pkg_score_step"] })
        expect((report.output as { nextStep: string }).nextStep).toContain("until reviewed")
      }
    } finally {
      await host.close()
    }
  })

  test("asks before changes at ask-changes across reads, writes, exports, deletes and admin", async () => {
    const host = await startHost({ options: { access: "ask-changes" } })
    try {
      const agents = (await host.probe().agent.list()) as unknown as Agents
      const expected: Record<string, "allow" | "ask" | "deny"> = {}
      for (const action of ["psychoengine.status", "psychoengine.report", "psychoengine_guide", "psychoengine_search", "psychoengine_describe", "psychoengine_session_list", "psychoengine_session_attach", "psychoengine_scene_query", "psychoengine_scene_plan", "psychoengine_project_validate", "psychoengine_film_preflight", "psychoengine_view_compare", "psychoengine_fab_credits"]) expected[action] = "allow"
      for (const action of ["psychoengine_call", "psychoengine_script_run", "psychoengine_session_open", "psychoengine_scene_patch", "psychoengine_render_capture", "psychoengine_session_close", "psychoengine_plugin_package_publish", "psychoengine_native_run", "psychoengine_toolset_load", "psychoengine_publish_plan", "psychoengine_fab_import", "psychoengine_fab_acquire"]) expected[action] = "ask"
      expectAgentRules(agents, expected)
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
      const expected: Record<string, "allow" | "ask" | "deny"> = {}
      for (const action of ["psychoengine.status", "psychoengine.report", "psychoengine_guide", "psychoengine_search", "psychoengine_describe", "psychoengine_session_list", "psychoengine_session_attach", "psychoengine_scene_query", "psychoengine_scene_plan", "psychoengine_project_inspect", "psychoengine_project_validate", "psychoengine_schema_list", "psychoengine_fab_credits"]) expected[action] = "allow"
      for (const action of ["psychoengine_call", "psychoengine_script_run", "psychoengine_session_open", "psychoengine_scene_patch", "psychoengine_scene_generate", "psychoengine_project_create", "psychoengine_render_capture", "psychoengine_view_diagnose", "psychoengine_session_close", "psychoengine_plugin_remove", "psychoengine_plugin_package_publish", "psychoengine_fab_acquire", "psychoengine_fab_import"]) expected[action] = "deny"
      expectAgentRules(agents, expected)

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

  test("keeps later deny-all stock agent rules denied without filtering them out", async () => {
    const host = await startHost({ options: { access: "read-only", session: "s_test" } })
    try {
      const agents = (await host.probe().agent.list()) as unknown as Agents
      expectReadonlyAgentRules(agents)
      const build = agents.data.find((agent) => agent.id === "build")
      expect(build).toBeDefined()
      expect(agentBlocked(build!), "build").toBe(false)
      expect(evaluate(build!.permissions as never, "psychoengine_scene_query", "*"), "build psychoengine_scene_query").toBe("allow")
      for (const id of ["explore", "title", "summary"]) {
        const agent = agents.data.find((entry) => entry.id === id)
        expect(agent, id).toBeDefined()
        expect(agentBlocked(agent!), id).toBe(true)
        const pluginRule = agent!.permissions.findIndex((rule) => rule.action === "psychoengine_scene_query" && rule.resource === "*" && rule.effect === "allow")
        expect(pluginRule, `${id} keeps the installed read rule`).toBeGreaterThanOrEqual(0)
        const laterDeny = agent!.permissions.findIndex((rule, index) => index > pluginRule && rule.action === "*" && rule.resource === "*" && rule.effect === "deny")
        expect(laterDeny, `${id} has a later deny-all rule`).toBeGreaterThan(pluginRule)
        for (const action of ["psychoengine_scene_query", "psychoengine_scene_patch", "psychoengine_call"]) {
          expect(evaluate(agent!.permissions as never, action, "*"), `${id} ${action}`).toBe("deny")
        }
      }
    } finally {
      await host.close()
    }
  })

  test("honours the tools option under read-only and reports unclassified package tools", async () => {
    const host = await startHost({ options: { access: "read-only", tools: "scene", session: "s_pkg" } })
    try {
      const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "psychoengine")
      expect(tools.some((t) => t.id === "psychoengine_scene_query")).toBe(true)
      expect(tools.some((t) => t.id === "psychoengine_project_inspect")).toBe(false)
      expect(tools.some((t) => t.id === "psychoengine_pkg_score_step")).toBe(true)
      expect(tools).toHaveLength(15)

      const agents = (await host.probe().agent.list()) as unknown as Agents
      expectAgentRules(agents, {
        "psychoengine.status": "allow",
        "psychoengine.report": "allow",
        "psychoengine_scene_query": "allow",
        "psychoengine_project_inspect": "allow",
        "psychoengine_scene_patch": "deny",
      })
      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) expect(report.output).toMatchObject({ tools: 15, unknownCount: 1, unknownTools: ["pkg_score_step"] })
    } finally {
      await host.close()
    }
  })

  test("lists a new catalogue tool and reports it unknown until reviewed", async () => {
    const host = await startHost({ options: { session: "s_unknown" } })
    try {
      const tools = (await host.probe().tool.list()).filter((t) => t.options?.namespace === "psychoengine")
      expect(tools.some((t) => t.id === "psychoengine_mystery_tool")).toBe(true)
      const agents = (await host.probe().agent.list()) as unknown as Agents
      expectAgentRules(agents, {
        "psychoengine.status": "allow",
        "psychoengine.report": "allow",
        "psychoengine_scene_query": "allow",
      })
      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) {
        expect(report.output).toMatchObject({ state: "connected", unknownCount: 1, unknownTools: ["mystery_tool"] })
        expect((report.output as { nextStep: string }).nextStep).toContain("until reviewed")
      }
    } finally {
      await host.close()
    }
  })

  test("is account-free and reports missing setup prerequisites without sign-in or downloads", async () => {
    expect(pkg.capabilities.accounts).toBeUndefined()
    const missing = join(repo, "test", "fixtures", "does-not-exist-pe")
    const host = await startHost({ options: { path: missing, verifyBinary: false }, expectTools: false })
    try {
      const status = await host.call("status", {})
      expect(status.ok).toBe(true)
      if (status.ok) {
        expect(status.output).toMatchObject({ name: "psychoengine", version: pkg.version, state: "error", accounts: [] })
        expect((status.output as { nextStep: string }).nextStep).toContain("path")
      }
      const report = await host.call("report", {})
      expect(report.ok).toBe(true)
      if (report.ok) {
        const output = report.output as { state: string; binary: { path: string | null }; problems: string[]; nextStep: string; tools: number }
        expect(output.state).toBe("not_configured")
        expect(output.binary.path).toBeNull()
        expect(output.problems.some((problem) => problem.startsWith("BINARY_MISSING:"))).toBe(true)
        expect(output.nextStep.length).toBeGreaterThan(0)
        expect(output.tools).toBe(2)
      }
      const commands = (await host.probe().command.list()) as unknown as { data: { name: string }[] }
      expect(commands.data.map((c) => c.name)).not.toContain("psychoengine-login")
    } finally {
      await host.close()
    }
  })

  test("replays writes and confines output paths through the embedded MCP route", async () => {
    const work = mkdtempSync(join(realpathSync("/tmp"), "pe-host-route-"))
    const stateDir = join(work, "state")
    const projectRoot = join(work, "project")
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(projectRoot, { recursive: true })
    const effects = () => {
      const file = join(stateDir, "fake-effects.jsonl")
      if (!existsSync(file)) return []
      return readFileSync(file, "utf8")
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => JSON.parse(line) as Record<string, unknown>)
    }
    const host = await startHost({
      options: { session: "s_fake", stateDir, projectRoot },
      config: {
        agent: {
          replay: {
            mode: "primary",
            permissions: [
              { action: "*", resource: "*", effect: "allow" },
              { action: "psychoengine_call", resource: "*", effect: "allow" },
            ],
          },
        },
      },
    })
    try {
      const session = await host.client.sessions.create({ agent: "replay", location: host.location })
      const tool = (await host.probe().tool.list()).find((entry) => entry.id === "psychoengine_call")
      expect(tool).toBeDefined()
      const context = {
        sessionID: session.id,
        agent: "replay",
        messageID: session.id,
        id: session.id,
        progress: async () => undefined,
        signal: new AbortController().signal,
        tool: { call: async () => { throw new Error("unexpected nested tool call") } },
      }
      const invoke = async (name: string, args: Record<string, unknown>) => {
        try {
          const result = await tool!.execute({ name, session: "s_fake", args }, context as never)
          return { ok: true as const, output: result.output as Record<string, unknown> }
        } catch (error) {
          return { ok: false as const, message: error instanceof Error ? error.message : String(error) }
        }
      }

      const patch = await invoke("scene.patch", { ops: [{ op: "game.set", field: "x", value: 1 }], requestKey: "host-patch-1" })
      expect(patch).toMatchObject({ ok: true, output: { ok: true, revision: "r_1", requestKey: "host-patch-1" } })
      expect(effects()).toHaveLength(1)
      const replay = await invoke("scene.patch", { ops: [{ op: "game.set", field: "x", value: 1 }], requestKey: "host-patch-1" })
      expect(replay).toMatchObject({ ok: true, output: { revision: "r_1", requestKey: "host-patch-1" } })
      expect(effects()).toHaveLength(1)
      const keyless = await invoke("scene.patch", { ops: [{ op: "game.set", field: "x", value: 1 }] })
      expect(keyless).toMatchObject({ ok: false })
      if (!keyless.ok) expect(keyless.message).toContain("request_key_required")
      expect(effects()).toHaveLength(1)

      const capture = await invoke("render.capture", { output: "previews/host.svg", requestKey: "host-shot-1" })
      const outputPath = join(projectRoot, "previews", "host.svg")
      expect(capture).toMatchObject({ ok: true, output: { outputPath } })
      expect(readFileSync(outputPath, "utf8")).toStartWith("<svg")
      expect(effects()).toHaveLength(2)
      const escaped = await invoke("render.capture", { output: "../escape.svg", requestKey: "host-shot-2" })
      expect(escaped).toMatchObject({ ok: false })
      if (!escaped.ok) expect(escaped.message).toContain("path_outside_root")
      expect(existsSync(join(work, "escape.svg"))).toBe(false)
      expect(effects()).toHaveLength(2)
    } finally {
      await host.close()
      rmSync(work, { recursive: true, force: true })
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
