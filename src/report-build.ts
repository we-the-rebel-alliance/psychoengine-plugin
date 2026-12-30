import type { Plugin } from "@opencode/plugin"
import { effectFor, rulesFor, type PermissionRule } from "@we-the-rebel-alliance/plugin-contract/access"
import { hostInRange, type Manifest, type MethodItem } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { PINNED_VERSION, PLUGIN_PACKAGE, SERVER_NAME } from "./constants.js"
import { browserFacts, type BrowserFacts, type BrowserStatus, type DoctorFacts } from "./provider/binary.js"
import type { ServerSource } from "./provider/server.js"
import { shortReason } from "./redact.js"
import type { AccessLevel, BinaryFacts, HostCheck, LiveFacts, Report, ReportFacts, State } from "./report.js"
import { VERSION } from "./version.js"

const NOTHING_TO_DO = "Nothing to do."
const SAFE_NAME = /^[a-z][a-z0-9_]{0,63}$/

const STATE_OF = {
  connected: "connected",
  pending: "connecting",
  failed: "failed",
  disabled: "disabled",
  needs_auth: "failed",
} as const

function defaultDoctor(): DoctorFacts {
  return {
    ready: null,
    version: null,
    mode: null,
    inventory: { verified: null, files: null },
    player: { ready: null },
    skillReady: null,
    reason: null,
  }
}

function defaultBrowser(): BrowserFacts {
  return {
    available: false,
    ready: null,
    host: null,
    components: { node: { ready: null, version: null }, playwright: { ready: null, version: null }, chromium: { ready: null, version: null } },
    webgpu: { available: null, adapter: null, reason: null },
    downloadBytes: null,
    reason: null,
  }
}

const toolNames = (manifest: Manifest): readonly string[] =>
  Object.keys(manifest.methods)
    .filter((method) => method.startsWith("mcp:") && method !== "mcp:*")
    .map((method) => method.slice("mcp:".length))

const classifiedNames = (manifest: Manifest): readonly string[] =>
  Object.keys(manifest.methods)
    .filter((method) => method !== "mcp:*")
    .map((method) => (method.startsWith("mcp:") ? method.slice("mcp:".length) : method))

function accessCounts(manifest: Manifest, level: AccessLevel) {
  const counts = { run: 0, ask: 0, off: 0 }
  for (const method of toolNames(manifest)) {
    const item = manifest.methods[`mcp:${method}`] as MethodItem
    const effect = effectFor(item, level)
    if (effect === "allow") counts.run += 1
    else if (effect === "ask") counts.ask += 1
    else counts.off += 1
  }
  return counts
}

export function agentRules(manifest: Manifest, level: AccessLevel): string {
  const rules: readonly PermissionRule[] = rulesFor(manifest, level)
  return rules.map((rule, index) => `  ${JSON.stringify(rule)}${index < rules.length - 1 ? "," : ""}`).join("\n")
}

export function buildReport(manifest: Manifest, facts: ReportFacts): Report {
  const conflict = facts.source?.type === "conflict"
  const binaryState: State | undefined = facts.binaryProblem
    ? /^BINARY_MISSING|^UNSUPPORTED_PLATFORM/.test(facts.binaryProblem)
      ? "not_configured"
      : "failed"
    : undefined
  const hostOutside = facts.host.version === null || !hostInRange(facts.host.version)
  const state: State = conflict
    ? "conflict"
    : hostOutside && facts.server === undefined
      ? "host_untested"
      : binaryState ?? (facts.server ? STATE_OF[facts.server.status] : "not_configured")

  const listed = facts.tools ?? []
  const known = new Set(classifiedNames(manifest))
  const unknown = listed.filter((tool) => !known.has(tool))
  const probe = facts.probe
  const binary: BinaryFacts = {
    ...facts.binary,
    version: probe?.version ?? facts.binary.version,
    tested: probe?.tested ?? (facts.binary.source === "package" && facts.binary.version === PINNED_VERSION),
  }
  const serverProblems: string[] = []
  if (facts.server?.status === "failed") {
    const detail = shortReason(facts.server.error ?? "unknown error") ?? "unknown error"
    serverProblems.push(`SERVER_NOT_REGISTERED: the ${SERVER_NAME} MCP server failed (${detail}). Next step: Run /psychoengine-doctor and fix the first failed check.`)
  } else if (facts.server?.status === "pending") {
    serverProblems.push("the server is still connecting")
  } else if (facts.server?.status === "disabled") {
    serverProblems.push(`the ${SERVER_NAME} MCP server is disabled`)
  } else if (facts.server?.status === "needs_auth") {
    serverProblems.push("PsychoEngine needs a sign-in.")
  }

  const live: LiveFacts = facts.live ?? { doctor: defaultDoctor(), browser: defaultBrowser() }
  const status: Omit<Report, "nextStep"> = {
    version: VERSION,
    state,
    ...(facts.server?.status === "failed" && facts.server.error ? { error: shortReason(facts.server.error) } : {}),
    ...(facts.source ? { source: facts.source } : {}),
    host: facts.host,
    binary,
    doctor: live.doctor,
    browser: live.browser,
    tools: listed.length,
    unknownCount: unknown.length,
    unknownTools: unknown.filter((name) => SAFE_NAME.test(name)).slice(0, 20),
    unguardedAgents: [...facts.unguardedAgents],
    access: accessCounts(manifest, facts.level),
    accessMode: facts.level,
    problems: [...new Set([...(facts.binaryProblem ? [facts.binaryProblem] : []), ...serverProblems, ...(facts.problems ?? [])])],
  }
  return { ...status, nextStep: nextStepOf(manifest, status) }
}

function nextStepOf(manifest: Manifest, status: Omit<Report, "nextStep">): string {
  const fatal = status.problems.find((problem) => problem.startsWith("OPTIONS_INVALID"))
  if (fatal) return fatal.split(" Next step: ")[1] ?? "Fix the plugin options, then restart OpenCode."
  if (status.state === "conflict") {
    const source = status.source as Extract<ServerSource, { type: "conflict" }>
    return `Your OpenCode config defines mcp.servers.${SERVER_NAME} as ${source.command}, overriding the plugin's entry. Remove it and restart OpenCode, or set the plugin's "path" option.`
  }
  if (status.state === "host_untested") {
    return `Use OpenCode ${manifest.plugin.host.opencode} when you need a tested target; this release is untested and still starts.`
  }
  if (status.state === "not_configured") {
    const unregistered = status.problems.find((problem) => problem.startsWith("SERVER_NOT_REGISTERED: "))
    if (unregistered) return unregistered.slice("SERVER_NOT_REGISTERED: ".length)
    return status.problems.find((problem) => problem.startsWith("BINARY_MISSING") || problem.startsWith("UNSUPPORTED_PLATFORM"))?.split(" Next step: ")[1] ?? "Run /psychoengine-install, then restart OpenCode."
  }
  if (status.state === "failed") {
    return status.error
      ? `the ${SERVER_NAME} MCP server failed (${status.error.length > 95 ? `${status.error.slice(0, 94)}…` : status.error}). Run /psychoengine-doctor.`
      : (status.problems[0]?.split(" Next step: ")[1] ?? "Run /psychoengine-doctor and fix the first failed check.")
  }
  if (status.state === "disabled") return `The ${SERVER_NAME} MCP server is disabled. Enable it in /mcps or remove "disabled": true.`
  if (status.state === "connecting") return `Ask again in a few seconds; if this stays, check whether another plugin removes the ${SERVER_NAME} server.`
  if (status.binary.source === "option" && status.binary.version !== null && !status.binary.tested) {
    return `The binary at ${status.binary.path} is pe ${status.binary.version}, not the pinned ${PINNED_VERSION}. Remove "path" to use the pinned release.`
  }
  if (status.doctor.reason !== null) return "Run /psychoengine-doctor to inspect pe doctor and pe browser status."
  if (status.doctor.ready === false || status.doctor.inventory.verified === false || status.doctor.player.ready === false || status.doctor.skillReady === false) {
    return "Run /psychoengine-doctor and repair the installation; reinstall with /psychoengine-install if files are missing."
  }
  if (status.browser.available && status.browser.ready === false) return "Run /psychoengine-browser-install to provision Node, Playwright Core and Chromium."
  if (status.browser.available && status.browser.ready === true && status.browser.webgpu.available === false) {
    return "WebGPU is unavailable in the provisioned Chromium. Run /psychoengine-doctor and check the GPU driver or browser flags."
  }
  if (status.unknownCount > 0) {
    return `PsychoEngine lists ${status.unknownCount} tool(s) this plugin does not classify; they run under all, ask for confirmation under ask-changes and are refused under read-only until reviewed. Update ${PLUGIN_PACKAGE} to a matching release.`
  }
  if (status.unguardedAgents.length) {
    return "Put the default rules shown by /psychoengine-status into each listed agent's permissions."
  }
  return NOTHING_TO_DO
}

interface ReportContext {
  readonly mcp: Pick<Plugin.Context["mcp"], "list">
  readonly tool: Pick<Plugin.Context["tool"], "list">
}

export async function readReport(
  manifest: Manifest,
  ctx: ReportContext,
  facts: Omit<ReportFacts, "host" | "level" | "unguardedAgents" | "binary" | "live"> & {
    readonly host: HostCheck
    readonly level: AccessLevel
    readonly binary: BinaryFacts
    readonly unguardedAgents: readonly string[]
    readonly live: () => Promise<{ readonly doctor: DoctorFacts; readonly browser: BrowserStatus }>
  },
): Promise<Report> {
  const [servers, tools, live] = await Promise.all([ctx.mcp.list(), ctx.tool.list(), facts.live()])
  const server = servers.data.find((entry) => entry.name === SERVER_NAME)
  // OpenCode lists a registered server a moment after the start: until then it is still connecting.
  const waiting =
    facts.binary.path !== null &&
    facts.source?.type !== "conflict" &&
    !(facts.problems ?? []).some((problem) => problem.startsWith("SERVER_NOT_REGISTERED"))
  const extraProblems = [...(facts.problems ?? [])]
  if (live.doctor.reason !== null) extraProblems.push(`DOCTOR_FAILED: ${shortReason(live.doctor.reason) ?? "pe doctor failed"}.`)
  if (live.browser.reason !== null) extraProblems.push(`BROWSER_UNAVAILABLE: ${shortReason(live.browser.reason) ?? "pe browser status failed"}.`)
  return buildReport(manifest, {
    ...facts,
    ...(server ? { server: server.status } : waiting ? { server: { status: "pending" as const } } : {}),
    live: { doctor: live.doctor, browser: browserFacts(live.browser) },
    ...(extraProblems.length ? { problems: extraProblems } : {}),
    tools: tools.filter((tool) => tool.options?.namespace === SERVER_NAME).map((tool) => tool.name),
  })
}
