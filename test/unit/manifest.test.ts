import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { checkManifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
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

describe("manifest", () => {
  test("validates cleanly under plugin-contract v0.10.0", () => {
    const checked = checkManifest(pkg.capabilities)
    expect(checked.ok).toBe(true)
    expect(manifest.plugin.name).toBe("psychoengine")
    expect(manifest.plugin.title).toBe("PsychoEngine")
    expect(manifest.plugin.host).toEqual({ opencode: ">=2.5.1 <2.7.0", tested: ["2.6.4"] })
    expect(manifest.accounts).toBeUndefined()
    expect(manifest.sources).toEqual([])
    expect(manifest.actions).toEqual([])
    expect(manifest.events).toEqual({})
    expect(manifest.toolList).toBeUndefined()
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
  })

  test("classifies the default tools, every registry operation and dynamic package tools truthfully", () => {
    expect(manifest.methods.status?.class).toBe("read")
    expect(manifest.methods.report?.class).toBe("read")
    for (const name of ["guide", "search", "describe", "session_list", "session_attach"]) {
      expect(manifest.methods[`mcp:${name}`]?.class, name).toBe("read")
    }
    expect(manifest.methods["mcp:session_open"]?.class).toBe("write")
    expect(manifest.methods["mcp:script_run"]?.class).toBe("admin")
    expect(manifest.methods["mcp:call"]?.class).toBe("admin")
    expect(manifest.methods["mcp:script_submit"]?.class).toBe("admin")
    expect(manifest.methods["mcp:native_run"]?.class).toBe("admin")
    expect(manifest.methods["mcp:render_capture"]?.class).toBe("export")
    expect(manifest.methods["mcp:view_diagnose"]?.class).toBe("export")
    expect(manifest.methods["mcp:plugin_package_publish"]?.class).toBe("export")
    expect(manifest.methods["mcp:session_close"]?.class).toBe("delete")
    expect(manifest.methods["mcp:plugin_remove"]?.class).toBe("delete")
    expect(manifest.methods["mcp:scene_query"]?.class).toBe("read")
    expect(manifest.methods["mcp:scene_patch"]?.class).toBe("write")
    expect(manifest.methods["mcp:toolset_load"]?.class).toBe("write")
    expect(manifest.methods["mcp:*"]?.class).toBe("admin")
    expect(manifest.methods["mcp:*"]?.operations).toEqual(["plugin.cook"])

    for (const name of ["mcp:call", "mcp:script_run", "mcp:script_submit", "mcp:native_run", "mcp:*"]) {
      expect(manifest.methods[name]?.class, name).not.toBe("read")
    }
    expect(manifest.methods["mcp:call"]?.operations).toHaveLength(pin.operations.length)
    expect(manifest.methods["mcp:call"]?.operations).toContain("script.run")
    expect(manifest.methods["mcp:call"]?.operations).toContain("scene.query")

    for (const operation of pin.operations) {
      const method = manifest.methods[`mcp:${operation.name.replaceAll(".", "_")}`]
      expect(method, operation.name).toBeDefined()
      expect(method?.class, operation.name).toBe(operation.class)
      expect(method?.operations, operation.name).toEqual([operation.name])
    }
    const mcpNames = Object.keys(manifest.methods)
      .filter((name) => name.startsWith("mcp:") && name !== "mcp:*")
      .map((name) => name.slice(4))
      .sort()
    expect(mcpNames).toEqual(for_expected())
  })

  test("matches the live-tools fixture and the pinned release", () => {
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

  test("summary is within the manifest cap", () => {
    expect(manifest.plugin.summary.length).toBeLessThanOrEqual(300)
    expect(manifest.plugin.summary).toContain("Not for Blender .blend DCC, Cycles rendering, or offline physics/fluid bakes: use baku")
  })

  test("no specific mcp row repeats the mcp:* wildcard exactly", () => {
    const wildcard = manifest.methods["mcp:*"]!
    for (const [name, item] of Object.entries(manifest.methods)) {
      if (!name.startsWith("mcp:") || name === "mcp:*") continue
      const sameOps =
        (item.operations ?? []).length === (wildcard.operations ?? []).length && (item.operations ?? []).every((operation) => (wildcard.operations ?? []).includes(operation))
      const same = item.class === wildcard.class && item.effect === wildcard.effect && sameOps
      expect(same, name).toBe(false)
    }
  })
})

function for_expected(): string[] {
  const names = ["call", ...liveTools.tools.map((tool) => tool.name)]
  return names.sort()
}
