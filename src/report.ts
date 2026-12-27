import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { BrowserFacts, DoctorFacts, BinarySource } from "./provider/binary.js"
import type { ServerSource } from "./provider/server.js"

const strings = { type: "array", items: { type: "string" } }
const count = { type: "integer", minimum: 0 }
const nullableString = { type: ["string", "null"] }
const nullableBoolean = { type: ["boolean", "null"] }

export type AccessLevel = "all" | "ask-changes" | "read-only"
export type State = "connected" | "connecting" | "failed" | "disabled" | "not_configured" | "conflict" | "host_untested"

export interface HostCheck {
  readonly version: string | null
  readonly range: string
  readonly tested: boolean
}

export function hostOf(manifest: Manifest, version: string): HostCheck {
  return { version: version === "" ? null : version, range: manifest.plugin.host.opencode, tested: manifest.plugin.host.tested.some((release) => release === version) }
}

export interface BinaryFacts {
  readonly path: string | null
  readonly version: string | null
  readonly source: BinarySource | null
  readonly verified: boolean
  readonly tested: boolean
  readonly supported: boolean
}

export interface LiveFacts {
  readonly doctor: DoctorFacts
  readonly browser: BrowserFacts
}

export interface ReportFacts {
  readonly server?: { readonly status: "connected" | "pending" | "disabled" | "failed" | "needs_auth"; readonly error?: string }
  readonly source?: ServerSource
  readonly host: HostCheck
  readonly level: AccessLevel
  readonly binary: BinaryFacts
  readonly binaryProblem?: string
  readonly probe?: { readonly version: string | null; readonly tested: boolean } | null
  readonly live?: LiveFacts
  readonly tools?: readonly string[]
  readonly unguardedAgents: readonly string[]
  readonly problems?: readonly string[]
}

export interface Report {
  readonly version: string
  readonly state: State
  readonly error?: string
  readonly source?: ServerSource
  readonly host: HostCheck
  readonly binary: BinaryFacts
  readonly doctor: DoctorFacts
  readonly browser: BrowserFacts
  readonly tools: number
  readonly unknownCount: number
  readonly unknownTools: readonly string[]
  readonly unguardedAgents: readonly string[]
  readonly access: { readonly run: number; readonly ask: number; readonly off: number }
  readonly accessMode: AccessLevel
  readonly problems: readonly string[]
  readonly nextStep: string
}

const STATE_TEXT: Record<State, string> = {
  connected: "connected",
  connecting: "connecting",
  failed: "failed",
  disabled: "disabled",
  not_configured: "not configured",
  conflict: "conflict",
  host_untested: "host untested",
}

function sourceText(source: ServerSource) {
  if (source.type === "plugin") return `${source.command}, registered by this plugin`
  if (source.type === "adopted") return `${source.command}, adopted from mcp.servers.psychoengine`
  return `your mcp.servers.psychoengine points at ${source.command}`
}

function binaryText({ binary }: Report) {
  const { path, version, source, verified, tested } = binary
  if (path === null) return "none"
  const flags = [verified ? "verified SHA-256" : "unverified", tested ? "pinned" : "untested"].join(", ")
  const origin = source === "option" ? "your path option" : source === "environment" ? "PSYCHOENGINE_BIN" : "the pinned release"
  return `pe ${version ?? "unknown version"} (${flags}; ${origin}) at ${path}`
}

const flag = (value: boolean | null, yes: string, no: string, unknown = "unknown") => (value === null ? unknown : value ? yes : no)

function doctorText({ doctor }: Report) {
  if (doctor.ready === null && doctor.reason !== null) return `unavailable (${doctor.reason})`
  const inventory = doctor.inventory.verified === null ? "unknown" : doctor.inventory.verified ? `verified (${doctor.inventory.files ?? "?"} files)` : "unverified"
  return `ready=${flag(doctor.ready, "yes", "no")}, inventory ${inventory}, player ${flag(doctor.player.ready, "ready", "not ready")}, skill ${flag(doctor.skillReady, "ready", "missing")}`
}

function browserText({ browser }: Report) {
  if (!browser.available) return `unavailable (${browser.reason ?? "browser status failed"})`
  const component = (name: string, value: { ready: boolean | null; version: string | null }) =>
    `${name} ${flag(value.ready, "ready", "missing")}${value.version ? ` ${value.version}` : ""}`
  const webgpu = browser.webgpu.available === null ? "unknown" : browser.webgpu.available ? `available${browser.webgpu.adapter ? ` (${browser.webgpu.adapter})` : ""}` : `unavailable${browser.webgpu.reason ? ` (${browser.webgpu.reason})` : ""}`
  return `${flag(browser.ready, "ready", "incomplete")}; ${component("node", browser.components.node)}, ${component("playwright", browser.components.playwright)}, ${component("chromium", browser.components.chromium)}; WebGPU ${webgpu}`
}

export function formatReport(status: Report) {
  const details = [status.error, status.source && sourceText(status.source)].filter(Boolean).join("; ")
  const lines = [
    "PsychoEngine status",
    `- Connection: ${STATE_TEXT[status.state]}${details ? ` (${details})` : ""}`,
    `- Access: ${status.access.run} run, ${status.access.ask} ask, ${status.access.off} off; option access is "${status.accessMode}"`,
    `- Binary: ${binaryText(status)}`,
    `- Doctor: ${doctorText(status)}`,
    `- Browser: ${browserText(status)}`,
    `- Tools: ${status.tools} available, ${status.unknownCount} unknown`,
    `- Agents without default rules: ${status.unguardedAgents.length ? status.unguardedAgents.join(", ") : "none"}`,
    `- OpenCode: ${status.host.version ?? "unknown version"} (${status.host.tested ? "tested" : "untested"}; supported range ${status.host.range})${status.problems.length ? `. ${status.problems.join(" ")}` : ""}`,
    `- Next step: ${status.nextStep}`,
  ]
  return lines.join("\n")
}

const componentSchema = {
  type: "object",
  required: ["ready", "version"],
  properties: { ready: nullableBoolean, version: nullableString },
}

export const REPORT_SCHEMA: Record<string, unknown> = {
  type: "object",
  required: [
    "version",
    "state",
    "host",
    "binary",
    "doctor",
    "browser",
    "tools",
    "unknownCount",
    "unknownTools",
    "unguardedAgents",
    "access",
    "accessMode",
    "problems",
    "nextStep",
  ],
  properties: {
    version: { type: "string" },
    state: { enum: ["connected", "connecting", "failed", "disabled", "not_configured", "conflict", "host_untested"] },
    error: { type: "string" },
    source: {
      type: "object",
      required: ["type"],
      properties: { type: { enum: ["plugin", "adopted", "conflict"] }, command: { type: "string" }, expected: { type: "string" } },
    },
    host: {
      type: "object",
      required: ["version", "range", "tested"],
      properties: { version: nullableString, range: { type: "string" }, tested: { type: "boolean" } },
    },
    binary: {
      type: "object",
      required: ["path", "version", "source", "verified", "tested", "supported"],
      properties: {
        path: nullableString,
        version: nullableString,
        source: { enum: ["package", "option", "environment", null] },
        verified: { type: "boolean" },
        tested: { type: "boolean" },
        supported: { type: "boolean" },
      },
    },
    doctor: {
      type: "object",
      required: ["ready", "version", "mode", "inventory", "player", "skillReady", "reason"],
      properties: {
        ready: nullableBoolean,
        version: nullableString,
        mode: nullableString,
        inventory: {
          type: "object",
          required: ["verified", "files"],
          properties: { verified: nullableBoolean, files: { type: ["integer", "null"], minimum: 0 } },
        },
        player: {
          type: "object",
          required: ["ready"],
          properties: { ready: nullableBoolean },
        },
        skillReady: nullableBoolean,
        reason: nullableString,
      },
    },
    browser: {
      type: "object",
      required: ["available", "ready", "host", "components", "webgpu", "downloadBytes", "reason"],
      properties: {
        available: { type: "boolean" },
        ready: nullableBoolean,
        host: nullableString,
        components: {
          type: "object",
          required: ["node", "playwright", "chromium"],
          properties: { node: componentSchema, playwright: componentSchema, chromium: componentSchema },
        },
        webgpu: {
          type: "object",
          required: ["available", "adapter", "reason"],
          properties: { available: nullableBoolean, adapter: nullableString, reason: nullableString },
        },
        downloadBytes: { type: ["integer", "null"], minimum: 0 },
        reason: nullableString,
      },
    },
    tools: count,
    unknownCount: count,
    unknownTools: strings,
    unguardedAgents: strings,
    access: {
      type: "object",
      required: ["run", "ask", "off"],
      properties: { run: count, ask: count, off: count },
    },
    accessMode: { enum: ["all", "ask-changes", "read-only"] },
    problems: strings,
    nextStep: { type: "string" },
  },
}

export const ReportRpc = {
  id: "psychoengine",
  methods: {
    report: {
      input: { type: "object", properties: {}, additionalProperties: false },
      output: REPORT_SCHEMA,
    },
  },
  events: {},
} as const
