import { describe, expect, test } from "vitest"
import { createHandlers } from "../../src/handlers/index.js"
import { manifest } from "../../src/manifest.js"
import { formatReport, REPORT_SCHEMA, type Report, type ReportFacts } from "../../src/report.js"
import { agentRules, buildReport, readReport } from "../../src/report-build.js"
import { classifyVendorCall } from "../../src/index.js"
import type { BrowserStatus, DoctorFacts } from "../../src/provider/binary.js"

const doctor: DoctorFacts = {
  ready: true,
  version: "0.2.2",
  mode: "distribution",
  inventory: { verified: true, files: 766 },
  player: { ready: true },
  skillReady: true,
  reason: null,
}

const browser: BrowserStatus = {
  available: true,
  ready: true,
  host: "macos-aarch64",
  components: {
    node: { ready: true, version: "24.24.0" },
    playwright: { ready: true, version: "1.62.1" },
    chromium: { ready: true, version: "151.0.7922.34" },
  },
  webgpu: { available: true, adapter: "apple metal-3", reason: null },
  downloadBytes: 0,
  reason: null,
  cache: "/cache",
  paths: { node: "/n", playwright: "/p", chromium: "/c" },
}

function sampleReport(overrides: Partial<ReportFacts> = {}): Report {
  return buildReport(manifest, {
    host: { version: "2.6.7", range: "2.6.7", tested: false },
    level: "all",
    binary: { path: "/bin/pe", version: "0.2.2", source: "package", verified: true, tested: true, supported: true },
    live: { doctor, browser },
    server: { status: "connected" },
    tools: ["guide", "scene_query", "call"],
    unguardedAgents: [],
    ...overrides,
  })
}

describe("handlers and report", () => {
  test("status and report handlers answer valid schema outputs", async () => {
    const report = sampleReport()
    const handlers = createHandlers({
      manifest,
      version: "0.0.0-beta.2",
      hostVersion: "2.6.7",
      report: async () => report,
    })
    expect(handlers.status!.description).toBe(manifest.methods.status?.description)
    expect(handlers.report!.description).toBe(manifest.methods.report?.description)
    const call = { unguardedAgents: async () => ({ ok: true as const, agents: [] }) }
    const statusRes = (await handlers.status!.run({}, call as never)) as Record<string, unknown>
    expect(statusRes.name).toBe("psychoengine")
    expect(statusRes.state).toBe("ready")
    expect(statusRes.accounts).toEqual([])
    expect(statusRes.nextStep).toBeNull()
    const reportRes = (await handlers.report!.run({}, call as never)) as Report
    expect(reportRes.doctor.inventory.verified).toBe(true)
    expect(reportRes.doctor.player.ready).toBe(true)
    expect(reportRes.doctor.skillReady).toBe(true)
    expect(reportRes.browser.webgpu.available).toBe(true)
    expect(reportRes.unknownCount).toBe(0)
    expect(REPORT_SCHEMA.required).toContain("doctor")
    expect(REPORT_SCHEMA.required).toContain("browser")
  })

  test("formatReport covers ready, unavailable, incomplete and WebGPU states", () => {
    const text = formatReport(sampleReport())
    expect(text).toContain("PsychoEngine status")
    expect(text).toContain("Doctor: ready=yes, inventory verified (766 files), player ready, skill ready")
    expect(text).toContain("Browser: ready; node ready 24.24.0, playwright ready 1.62.1, chromium ready 151.0.7922.34; WebGPU available (apple metal-3)")
    expect(text).toContain("Next step: Nothing to do.")
    expect(agentRules(manifest, "ask-changes")).toContain('"psychoengine_script_run"')
    expect(agentRules(manifest, "ask-changes")).toContain('{"action":"psychoengine_fab_acquire","resource":"*","effect":"ask"}')
    expect(agentRules(manifest, "ask-changes")).toContain('{"action":"psychoengine_fab_credits","resource":"*","effect":"allow"}')
    expect(agentRules(manifest, "read-only")).toContain('"psychoengine_scene_query"')
    expect(agentRules(manifest, "read-only")).not.toContain('"psychoengine_*"')

    const unavailable = formatReport(
      sampleReport({
        live: {
          doctor: { ...doctor, ready: null, inventory: { verified: null, files: null }, player: { ready: null }, skillReady: null, reason: "pe doctor failed" },
          browser: { ...browser, available: false, ready: null, components: { node: { ready: null, version: null }, playwright: { ready: null, version: null }, chromium: { ready: null, version: null } }, webgpu: { available: null, adapter: null, reason: null }, reason: "pe browser status failed" },
        },
      }),
    )
    expect(unavailable).toContain("Doctor: unavailable (pe doctor failed)")
    expect(unavailable).toContain("Browser: unavailable (pe browser status failed)")
  })

  test("next steps respond to doctor, browser, WebGPU, binary and unknown-tool problems", () => {
    expect(sampleReport({ live: { doctor: { ...doctor, inventory: { verified: false, files: 1 } }, browser } }).nextStep).toContain("/psychoengine-doctor")
    expect(sampleReport({ live: { doctor, browser: { ...browser, ready: false } } }).nextStep).toContain("/psychoengine-browser-install")
    expect(sampleReport({ live: { doctor, browser: { ...browser, webgpu: { available: false, adapter: null, reason: "no adapter" } } } }).nextStep).toContain("WebGPU is unavailable")
    expect(sampleReport({ live: { doctor: { ...doctor, reason: "boom" }, browser } }).nextStep).toContain("/psychoengine-doctor")
    expect(sampleReport({ binary: { path: "/bin/pe", version: "0.1.0", source: "option", verified: false, tested: false, supported: true } }).nextStep).toContain("not the pinned 0.2.2")
  })

  test("unknownCount counts unclassified tools without a wildcard row", () => {
    const withUnknown = sampleReport({ tools: ["guide", "scene_query", "pkg_score_step", "call"] })
    expect(withUnknown.unknownCount).toBe(1)
    expect(withUnknown.unknownTools).toEqual(["pkg_score_step"])
    expect(withUnknown.nextStep).toContain("until reviewed")
    expect(withUnknown.nextStep).toContain("Update github:we-the-rebel-alliance/psychoengine-plugin")
    const report = sampleReport({ tools: ["guide", "mystery_tool", "../bad"] })
    expect(report.unknownCount).toBe(2)
    expect(report.unknownTools).toEqual(["mystery_tool"])
  })


  test("classifies send/share direct tools, call dispatch from the manifest, and sensitive scripts", () => {
    expect(classifyVendorCall("fab_acquire", { requestKey: "k" })).toEqual({ class: "share", forced: true })
    expect(classifyVendorCall("network_listen", { transport: "relay", requestKey: "k" })).toEqual({ class: "share", forced: true })
    expect(classifyVendorCall("plugin_package_publish", { requestKey: "k" })).toEqual({ class: "share", forced: true })
    expect(classifyVendorCall("publish_plan", {})).toEqual({ class: "send", forced: true })

    expect(classifyVendorCall("call", { name: "fab.acquire", args: {}, session: "s" })).toEqual({ class: "share", forced: true })
    expect(classifyVendorCall("call", { name: "network.listen", args: {}, session: "s" })).toEqual({ class: "share", forced: true })
    expect(classifyVendorCall("call", { name: "NETWORK.LISTEN", args: {}, session: "s" })).toEqual({ class: "share", forced: true })
    expect(classifyVendorCall("call", { name: "plugin.package.publish", args: {}, session: "s" })).toEqual({ class: "share", forced: true })
    expect(classifyVendorCall("call", { name: "publish.plan", args: {}, session: "s" })).toEqual({ class: "send", forced: true })
    expect(classifyVendorCall("call", { name: "fab.import", args: {} })).toEqual({ class: "write" })
    expect(classifyVendorCall("call", { name: "scene.query", args: {} })).toEqual({ class: "read" })
    expect(classifyVendorCall("scene_patch", {})).toBeUndefined()
    expect(classifyVendorCall("call", { name: "script.run", args: { source: 'await call("network.listen", {})' } })).toEqual({ class: "share", forced: true })
    expect(classifyVendorCall("call", { name: "script.submit", args: { source: "return 1" } })).toEqual({ class: "admin" })

    expect(classifyVendorCall("script_run", { source: 'await call("scene.query", {})' })).toBeUndefined()
    expect(classifyVendorCall("script_run", { source: 'await call("network.listen", { transport: "relay" })' })).toEqual({ class: "share", forced: true })
    expect(classifyVendorCall("script_run", { source: 'await call("NETWORK.OPEN", {})' })).toEqual({ class: "share", forced: true })
    expect(classifyVendorCall("script_submit", { source: 'await call("Fab.Acquire", {})' })).toEqual({ class: "share", forced: true })
    expect(classifyVendorCall("script_run", { source: 'await call("plugin.package.publish", {})' })).toEqual({ class: "share", forced: true })
    expect(classifyVendorCall("script_run", { source: 'await call("publish.plan", {})' })).toEqual({ class: "send", forced: true })
    expect(classifyVendorCall("script_run", { source: `${"// ".repeat(80)}call("network.listen", {})` })).toEqual({ class: "share", forced: true })
  })

  test("access counts are truthful for each level", () => {
    expect(sampleReport({ level: "all" }).access).toEqual({ run: 176, ask: 142, off: 0 })
    const ask = sampleReport({ level: "ask-changes" }).access
    expect(ask).toEqual({ run: 176, ask: 142, off: 0 })
    const readOnly = sampleReport({ level: "read-only" }).access
    expect(readOnly).toEqual({ run: 176, ask: 0, off: 142 })
  })

  test("host untested report names 2.6.7 without offering an override", () => {
    const denied = sampleReport({
      host: { version: "2.6.4", range: "2.6.7", tested: false },
      server: undefined,
    })
    expect(denied.state).toBe("host_untested")
    expect(denied.nextStep).toContain("Use OpenCode 2.6.7")
    expect(denied.nextStep).not.toContain("allowUntestedHost")
  })

  test("readReport reads servers, tools and live facts and reports live failures as problems", async () => {
    const read = await readReport(
      manifest,
      {
        mcp: { list: async () => ({ data: [{ name: "psychoengine", status: { status: "connected" } }] }) as never },
        tool: {
          list: async () =>
            [
              { id: "psychoengine_status", name: "status", options: { namespace: "psychoengine" } },
              { id: "psychoengine_report", name: "report", options: { namespace: "psychoengine" } },
              { id: "psychoengine_guide", name: "guide", options: { namespace: "psychoengine" } },
              { id: "psychoengine_scene_query", name: "scene_query", options: { namespace: "psychoengine" } },
              { id: "other_tool", name: "other", options: { namespace: "other" } },
            ] as never,
        },
      },
      {
        host: { version: "2.6.7", range: "2.6.7", tested: false },
        level: "all",
        binary: { path: "/bin/pe", version: "0.2.2", source: "package", verified: true, tested: true, supported: true },
        unguardedAgents: [],
        live: async () => ({ doctor, browser }),
      },
    )
    expect(read.state).toBe("connected")
    expect(read.tools).toBe(4)
    expect(read.unknownCount).toBe(0)
    expect(read).not.toHaveProperty("browser.paths")

    const failed = await readReport(
      manifest,
      {
        mcp: { list: async () => ({ data: [{ name: "psychoengine", status: { status: "failed", error: "token abc12345678" } }] }) as never },
        tool: { list: async () => [] as never },
      },
      {
        host: { version: "2.6.7", range: "2.6.7", tested: false },
        level: "read-only",
        binary: { path: "/bin/pe", version: null, source: "package", verified: false, tested: false, supported: true },
        binaryProblem: "BINARY_UNVERIFIED: tampered file. Next step: Run /psychoengine-install.",
        unguardedAgents: ["build"],
        live: async () => ({
          doctor: { ...doctor, reason: "doctor exploded" },
          browser: { ...browser, available: false, reason: "browser exploded" },
        }),
      },
    )
    expect(failed.state).toBe("failed")
    expect(failed.error).toBe("token [redacted]")
    expect(failed.problems.some((problem) => problem.startsWith("DOCTOR_FAILED:"))).toBe(true)
    expect(failed.problems.some((problem) => problem.startsWith("BROWSER_UNAVAILABLE:"))).toBe(true)
    expect(failed.nextStep).toContain("token [redacted]")
    expect(failed.problems.some((problem) => problem.includes("Run /psychoengine-install."))).toBe(true)
  })
})
