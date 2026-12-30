import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { effectFor, evaluate, rulesFor } from "@we-the-rebel-alliance/plugin-contract/access"
import { checkManifest, hostInRange } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { assertHost, missingHostApis } from "@we-the-rebel-alliance/plugin-contract/register"
import { manifest } from "../../src/manifest.js"

const root = fileURLToPath(new URL("../../", import.meta.url))
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))
const pin = JSON.parse(readFileSync(join(root, "manifest", "psychoengine.json"), "utf8")) as {
  version: string
  operations: { name: string; class: string; effect: string; grant: string }[]
  targets: Record<string, { target: string; archive: string; archiveSha256: string; archiveBytes: number }>
}
const liveTools = JSON.parse(readFileSync(join(root, "test", "fixtures", "live-tools.json"), "utf8")) as {
  tools: { name: string; operation: string; class: string; domain: string }[]
  default: string[]
}

const CONCRETE = Object.keys(manifest.methods).filter((name) => name !== "mcp:*")

describe("manifest", () => {
  test("validates cleanly under the v2 manifest schema and pins OpenCode 2.6.7 with tested empty", () => {
    const checked = checkManifest(pkg.capabilities)
    expect(checked.ok).toBe(true)
    expect(manifest.plugin.name).toBe("psychoengine")
    expect(manifest.plugin.title).toBe("PsychoEngine")
    expect(manifest.plugin.host).toEqual({ opencode: "2.6.7", tested: [] })
    expect(hostInRange("2.6.7")).toBe(true)
    expect(hostInRange("2.6.4")).toBe(false)
    expect(hostInRange("2.7.0")).toBe(false)
    expect(manifest.accounts).toBeUndefined()
    expect(manifest.sources).toEqual([])
    expect(manifest.actions).toEqual([])
    expect(manifest.events).toEqual({})
    expect(manifest.toolList).toBeUndefined()
    expect(pkg.version).toBe("0.0.5")
  })

  test("declares every upstream egress host and the plugin options", () => {
    expect(manifest.egress?.hosts).toEqual(["github.com", "*.githubusercontent.com", "nodejs.org", "storage.googleapis.com", "registry.npmjs.org"])
    const options = manifest.options as { properties: Record<string, unknown>; additionalProperties: unknown }
    expect(options.additionalProperties).toBe(false)
    for (const name of [
      "access",
      "allowUntestedHost",
      "path",
      "verifyBinary",
      "installDir",
      "stateDir",
      "browserCacheDir",
      "projectRoot",
      "session",
      "tools",
      "noOutputSchema",
    ]) {
      expect(options.properties[name], name).toBeDefined()
    }
    expect((options.properties.allowUntestedHost as { description: string }).description).toContain("No effect")
    expect((options.properties.access as { description: string }).description).toContain("ask-changes")
    expect((options.properties.access as { description: string }).description).toContain("mutating")
  })

  test("declares register methods with live metadata and one concrete MCP expansion", () => {
    expect(manifest.methods.status).toMatchObject({
      class: "read",
      accounts: "none",
      description: "Read PsychoEngine's connection state, host support, account-free status and next step. Takes no input. Use for a quick readiness check; use report for binary, doctor, browser and WebGPU diagnostics.",
      input: { type: "object", properties: {}, additionalProperties: false },
    })
    expect(manifest.methods.report).toMatchObject({
      class: "read",
      accounts: "none",
      description: "Read PsychoEngine's full diagnostic report: pinned binary, pe doctor inventory, player and skill readiness, browser and WebGPU status, available tools and next step. Takes no input. Use after status or when setup fails; not for scene or project work.",
      input: { type: "object", properties: {}, additionalProperties: false },
    })
    expect(manifest.methods.status?.effect).toBeUndefined()
    expect(manifest.methods.report?.effect).toBeUndefined()

    expect(manifest.methods["mcp:*"]).toBeUndefined()
    expect(manifest.methods["mcp:call"]).toMatchObject({ class: "admin" })
    expect(manifest.methods["mcp:call"]?.effect).toBeUndefined()
    expect(manifest.methods["mcp:call"]?.operations).toHaveLength(pin.operations.length)
    expect(manifest.methods["mcp:call"]?.operations).toContain("script.run")
    expect(manifest.methods["mcp:call"]?.operations).toContain("scene.query")
    expect(manifest.methods["mcp:call"]?.operations).toContain("fab.acquire")
    expect(manifest.methods["mcp:fab_acquire"]).toMatchObject({
      class: "share",
      accounts: "none",
      operations: ["fab.acquire"],
      description: expect.stringMatching(/unverified/),
    })
    expect(manifest.methods["mcp:fab_acquire"]?.effect).toBeUndefined()
    expect(manifest.methods["mcp:fab_credits"]).toMatchObject({
      class: "read",
      accounts: "none",
      operations: ["fab.credits"],
      description: expect.stringMatching(/does not acquire assets/),
    })
    expect(manifest.methods["mcp:fab_credits"]?.effect).toBeUndefined()
    expect(manifest.methods["mcp:fab_import"]).toMatchObject({ class: "write", operations: ["fab.import"] })
    expect(manifest.methods["mcp:fab_import"]?.effect).toBeUndefined()
    for (const name of ["mcp:script_run", "mcp:script_submit", "mcp:native_run"]) {
      expect(manifest.methods[name]?.class, name).toBe("admin")
      expect(manifest.methods[name]?.effect, name).toBeUndefined()
    }
    expect(manifest.methods["mcp:plugin_package_publish"]).toMatchObject({ class: "share" })
    expect(manifest.methods["mcp:plugin_package_publish"]?.effect).toBeUndefined()
    expect(manifest.methods["mcp:network_listen"]).toMatchObject({ class: "share" })
    expect(manifest.methods["mcp:network_listen"]?.effect).toBeUndefined()
    for (const name of ["mcp:export_web", "mcp:render_capture", "mcp:view_diagnose", "mcp:session_close", "mcp:plugin_remove"]) {
      expect(["export", "delete"], name).toContain(manifest.methods[name]?.class)
      expect(manifest.methods[name]?.effect, name).toBeUndefined()
    }
    expect(manifest.methods["mcp:publish_plan"]).toMatchObject({ class: "send" })
    expect(manifest.methods["mcp:publish_plan"]?.effect).toBeUndefined()
    expect(manifest.methods["mcp:scene_query"]).toEqual({ class: "read", accounts: "none", operations: ["scene.query"] })
    expect(manifest.methods["mcp:scene_plan"]).toEqual({ class: "read", accounts: "none", operations: ["scene.plan"] })

    expect(CONCRETE).toHaveLength(320)
    expect(Object.keys(manifest.methods)).toHaveLength(320)
    for (const operation of pin.operations) {
      const method = manifest.methods[`mcp:${operation.name.replaceAll(".", "_")}`]
      expect(method, operation.name).toBeDefined()
      const expectedClass =
        operation.name === "plugin.package.publish" ||
        operation.name === "fab.acquire" ||
        operation.name === "network.listen"
          ? "share"
          : operation.class
      expect(method?.class, operation.name).toBe(expectedClass)
      expect(method?.operations, operation.name).toEqual([operation.name])
      expect(method?.effect, operation.name).toBeUndefined()
    }
    const mcpNames = Object.keys(manifest.methods)
      .filter((name) => name.startsWith("mcp:") && name !== "mcp:*")
      .map((name) => name.slice(4))
      .sort()
    expect(mcpNames).toEqual(expectedMcpNames())
    expect(new Set(mcpNames).size).toBe(mcpNames.length)
  })

  test("follows allow-by-default rules at all, asks for mutating methods at ask-changes, denies them at read-only, and declares no wildcard rule", () => {
    expect(manifest.plugin.localMachine).toBe(true)
    const reads = ["guide", "search", "describe", "scene_query", "scene_plan", "project_validate", "film_preflight", "view_compare", "fab_credits", "fab_inspect", "fab_search"]
    const mutating = [
      "scene_patch",
      "render_capture",
      "export_web",
      "session_open",
      "toolset_load",
      "fab_import",
      "publish_plan",
      "plugin_package_publish",
      "fab_acquire",
      "network_listen",
      "session_close",
      "plugin_remove",
      "script_run",
      "script_submit",
      "native_run",
      "call",
    ]
    for (const level of ["all", "ask-changes"] as const) {
      const rules = rulesFor(manifest, level)
      expect(evaluate(rules as never, "psychoengine.status", "*"), level).toBe("allow")
      expect(evaluate(rules as never, "psychoengine.report", "*"), level).toBe("allow")
      for (const tool of reads) {
        expect(evaluate(rules as never, `psychoengine_${tool}`, "*"), `${level} ${tool}`).toBe("allow")
      }
      for (const tool of mutating) {
        expect(evaluate(rules as never, `psychoengine_${tool}`, "*"), `${level} ${tool}`).toBe(level === "all" ? "allow" : "ask")
      }
      expect(rules.some((rule) => rule.action === "psychoengine_*" || rule.action === "psychoengine_mystery_tool" || rule.action === "psychoengine_pkg_score_step"), level).toBe(false)
    }
    const readOnly = rulesFor(manifest, "read-only")
    expect(evaluate(readOnly as never, "psychoengine.status", "*")).toBe("allow")
    expect(evaluate(readOnly as never, "psychoengine_scene_query", "*")).toBe("allow")
    expect(evaluate(readOnly as never, "psychoengine_scene_plan", "*")).toBe("allow")
    expect(evaluate(readOnly as never, "psychoengine_fab_credits", "*")).toBe("allow")
    expect(readOnly.some((rule) => rule.action === "psychoengine_*")).toBe(false)
    for (const tool of mutating) {
      expect(evaluate(readOnly as never, `psychoengine_${tool}`, "*"), tool).toBe("deny")
    }
    for (const [name, item] of Object.entries(manifest.methods)) {
      if (name.startsWith("mcp:") || name === "mcp:*") continue
      expect(effectFor(item, "all"), name).toBe("allow")
    }
  })

  test("matches the synthetic tools fixture and the pinned release", () => {
    expect(pin.version).toBe("0.2.2")
    expect(Object.keys(pin.targets).sort()).toEqual(["darwin-arm64", "darwin-x64", "linux-x64-gnu", "win32-x64"])
    expect(pin.operations.filter((operation) => operation.name.includes("."))).toHaveLength(313)
    expect(pin.operations).toHaveLength(317)
    expect(liveTools.tools).toHaveLength(317)
    for (const tool of liveTools.tools) {
      const operation = pin.operations.find((entry) => entry.name === tool.operation)
      expect(operation, tool.operation).toBeDefined()
      expect(operation?.class).toBe(tool.class)
    }
    for (const name of liveTools.default) {
      expect(manifest.methods[`mcp:${name}`], name).toBeDefined()
    }
  })

  test("declares its plugin error codes with one-line meanings", () => {
    for (const code of [
      "SERVER_NOT_REGISTERED",
      "BINARY_MISSING",
      "BINARY_UNVERIFIED",
      "UNSUPPORTED_PLATFORM",
      "STATUS_UNAVAILABLE",
      "DOCTOR_FAILED",
      "BROWSER_UNAVAILABLE",
      "INSTALL_FAILED",
    ]) {
      const entry = manifest.errors?.[code]
      expect(entry, code).toBeDefined()
      expect(entry?.surface).toBe("status")
      expect(entry?.meaning.length).toBeLessThanOrEqual(200)
    }
  })

  test("summary and method descriptions are single-line and within their caps", () => {
    expect(manifest.plugin.summary.length).toBeLessThanOrEqual(300)
    expect(manifest.plugin.summary).not.toMatch(/[\r\n]/)
    expect(manifest.plugin.summary).toContain("Not for Blender .blend DCC, Cycles rendering, or offline physics/fluid bakes: use baku")
    for (const [name, method] of Object.entries(manifest.methods)) {
      if (method.description === undefined) continue
      expect(method.description.length, name).toBeLessThanOrEqual(300)
      expect(method.description, name).not.toMatch(/[\r\n]/)
    }
  })

  test("documents the Fab acquire forced ask and read-only credit policy without inventing a price", () => {
    expect(manifest.sources).toEqual([])
    expect(manifest.actions).toEqual([])
    const security = readFileSync(join(root, "docs", "security.md"), "utf8")
    expect(security).toContain("Fab marketplace policy")
    expect(security).toContain("no authoritative Fab price")
    expect(security).toContain("mcp:fab_acquire")
    expect(security).toContain('mcp:fab_credits')
    expect(security).toContain("never runs `fab.accept`")
    expect(security).not.toMatch(/\$\d|USD\s*\d|credits?\s*=\s*\$/i)
    const skill = readFileSync(join(root, "skills", "psychoengine", "SKILL.md"), "utf8")
    expect(skill).toContain('operation `"fab.acquire"`')
    expect(skill).toContain("never runs `fab.accept`")
    expect(skill).toContain("`fab.credits` is a read-only credit lookup")
  })

  test("contains no stale or unclassified tool reference in docs or skills", () => {
    const concrete = new Set(Object.keys(manifest.methods).filter((name) => name.startsWith("mcp:") && name !== "mcp:*").map((name) => name.slice(4)))
    concrete.add("status")
    concrete.add("report")
    const files = ["README.md", "AGENTS.md", "docs/reference/access.md", "docs/capabilities.md", "skills/psychoengine/SKILL.md", "skills/psychoengine/references/preview.md", "skills/psychoengine/references/directing.md", "skills/psychoengine/references/diagnostics.md"]
    for (const file of files) {
      const text = readFileSync(join(root, file), "utf8")
      for (const match of text.matchAll(/psychoengine_([a-z0-9_]+)/g)) {
        expect(concrete.has(match[1]!), `${file}: psychoengine_${match[1]}`).toBe(true)
      }
    }
  })
})

function expectedMcpNames(): string[] {
  const names = ["call", ...liveTools.tools.map((tool) => tool.name)]
  return names.sort()
}

describe("the host gate", () => {
  test("starts on every release, reports untested status and refuses only a missing required API", () => {
    const exact = assertHost({ app: { version: "2.6.7" }, options: { allowUntestedHost: false } }, pkg.capabilities)
    expect(exact.tested).toBe(false)
    expect(exact.note).toContain("has not been recorded as tested yet")
    for (const version of ["2.6.4", "2.7.0", "3.0.0"]) {
      const status = assertHost({ app: { version }, options: { allowUntestedHost: true } }, pkg.capabilities)
      expect(status.version).toBe(version)
      expect(status.tested).toBe(false)
      expect(status.note).toContain("untested")
    }
    const missing = { app: { version: "2.7.0" }, options: { allowUntestedHost: true }, agent: {} }
    expect(missingHostApis(missing)).toContain("ctx.permission.assert")
    expect(() => assertHost(missing, pkg.capabilities)).toThrow(/^UNAVAILABLE: psychoengine needs .*ctx\.rpc\.register/)
  })
})
