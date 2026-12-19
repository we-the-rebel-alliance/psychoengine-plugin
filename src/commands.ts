import type { Plugin } from "@opencode/plugin"
import { rulesFor, unguardedAgents as missingAgents } from "@we-the-rebel-alliance/plugin-contract/access"
import { redactReason } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { errorText, PINNED_VERSION } from "./constants.js"
import { packageRoot } from "./package.js"
import type { LiveCheck, PsychoProvider } from "./provider/index.js"
import { installBrowser, probeVersion, resolveBinary, type BinaryInfo } from "./provider/binary.js"
import { engineEnvironment } from "./provider/server.js"
import { reasonOf, shortReason } from "./redact.js"
import { formatReport, type HostCheck } from "./report.js"
import { agentRules } from "./report-build.js"

interface CommandContext {
  readonly command: Pick<Plugin.Context["command"], "transform">
  readonly session: Pick<Plugin.Context["session"], "synthetic">
  readonly agent: Pick<Plugin.Context["agent"], "list">
}

async function guarded(ctx: CommandContext, manifest: Manifest, provider: PsychoProvider): Promise<{ agents: readonly string[]; problem?: string }> {
  try {
    const agents = (await ctx.agent.list()).data
    return { agents: missingAgents(agents, rulesFor(manifest, provider.options?.access ?? "all")) }
  } catch (error) {
    return {
      agents: [],
      problem: `UNAVAILABLE: the agent list could not be read (${redactReason(error instanceof Error ? error.message : String(error))}).`,
    }
  }
}

async function readReport(ctx: CommandContext, manifest: Manifest, provider: PsychoProvider) {
  const agents = await guarded(ctx, manifest, provider)
  return provider.report(agents.agents, agents.problem === undefined ? [] : [agents.problem])
}

export function registerStatusCommand(ctx: CommandContext, manifest: Manifest, provider: PsychoProvider) {
  return ctx.command.transform((editor) =>
    editor.add({
      name: "psychoengine-status",
      description: "Show PsychoEngine's binary, pe doctor readiness, browser and WebGPU status, tools and next step",
      execute: async ({ sessionID }) => {
        const text = await readReport(ctx, manifest, provider).then(
          (report) => {
            const lines = formatReport(report)
            return report.unguardedAgents.length === 0
              ? lines
              : `${lines}\n\nThe default rules to paste into each listed agent:\n${agentRules(manifest, report.accessMode)}`
          },
          (cause: unknown) => {
            const reason = shortReason(cause instanceof Error ? cause.message : String(cause))
            return errorText("STATUS_UNAVAILABLE", `Could not read PsychoEngine's status${reason ? ` (${reason})` : ""}.`, "Restart OpenCode, then run /psychoengine-status again.")
          },
        )
        await ctx.session.synthetic({ sessionID, text, description: "PsychoEngine status", resume: false })
      },
    }),
  )
}

interface DoctorInput {
  readonly binary?: BinaryInfo | undefined
  readonly host: HostCheck
  readonly live: LiveCheck
  readonly version: string | null
  readonly problems: readonly string[]
}

export function renderDoctor(input: DoctorInput): string {
  const { binary, live } = input
  const lines = ["PsychoEngine doctor"]
  if (binary === undefined) {
    lines.push("- Binary: none", "- Next step: Run /psychoengine-install, then restart OpenCode.")
    return lines.join("\n")
  }
  lines.push(`- Binary: ${binary.path}`)
  lines.push(
    `  pe ${input.version ?? binary.version ?? "unknown version"} · ${binary.verified ? "verified against manifest/psychoengine.json" : "unverified"} · ${
      (input.version ?? binary.version) === PINNED_VERSION ? `pinned ${PINNED_VERSION}` : `not the pinned ${PINNED_VERSION}`
    } · ${binary.platform}`,
  )
  const doctor = live.doctor
  if (doctor.reason !== null) {
    lines.push(`- Doctor: unavailable (${shortReason(doctor.reason) ?? "pe doctor failed"})`)
  } else {
    const inventory = doctor.inventory.verified === true ? `verified (${doctor.inventory.files ?? "?"} files)` : doctor.inventory.verified === false ? "unverified" : "unknown"
    lines.push(`- Doctor: mode ${doctor.mode ?? "unknown"} · inventory ${inventory} · player ${doctor.player.ready === true ? "ready" : "not ready"} · skill ${doctor.skillReady === true ? "ready" : "missing"}`)
  }
  const browser = live.browser
  if (!browser.available) {
    lines.push(`- Browser: unavailable (${shortReason(browser.reason ?? "pe browser status failed") ?? "unknown error"})`)
    lines.push("- Next step: Run pe browser status or /psychoengine-doctor, then check the browserCacheDir option.")
  } else {
    const component = (name: string, value: { ready: boolean | null; version: string | null }) => `${name} ${value.ready === true ? "ready" : "missing"}${value.version ? ` ${value.version}` : ""}`
    lines.push(`- Browser: ${browser.ready === true ? "ready" : "incomplete"} · ${component("node", browser.components.node)} · ${component("playwright", browser.components.playwright)} · ${component("chromium", browser.components.chromium)}`)
    if (browser.webgpu.available === true) lines.push(`- WebGPU: available${browser.webgpu.adapter ? ` (${browser.webgpu.adapter})` : ""}`)
    else lines.push(`- WebGPU: unavailable${browser.webgpu.reason ? ` (${shortReason(browser.webgpu.reason) ?? "probe failed"})` : ""}`)
    if (browser.ready !== true) {
      const missing = browser.downloadBytes !== null && browser.downloadBytes > 0 ? ` (${browser.downloadBytes} bytes to download)` : ""
      lines.push(`- Next step: Run /psychoengine-browser-install to provision Node, Playwright Core and Chromium${missing}.`)
    }
  }
  if (input.problems.length > 0) lines.push(`- Problems: ${input.problems.join(" ")}`)
  return lines.join("\n")
}

export function registerDoctorCommand(ctx: CommandContext, provider: PsychoProvider) {
  return ctx.command.transform((editor) =>
    editor.add({
      name: "psychoengine-doctor",
      description: "Diagnose PsychoEngine's binary, pe doctor inventory, player, skill, browser runtime and WebGPU availability",
      execute: async ({ sessionID }) => {
        const binary = provider.binary
        const env = engineEnvironment(provider.options ?? {}, binary?.root)
        const live = await provider.live(true)
        const probed = binary ? await probeVersion(binary.path, env) : { version: null, tested: false }
        const text = renderDoctor({
          binary,
          host: provider.host,
          live,
          version: probed.version,
          problems: provider.problems(),
        })
        await ctx.session.synthetic({ sessionID, text, description: "PsychoEngine doctor", resume: false })
      },
    }),
  )
}

export function registerInstallCommand(ctx: CommandContext, provider: PsychoProvider) {
  return ctx.command.transform((editor) =>
    editor.add({
      name: "psychoengine-install",
      description: "Download and verify the pinned PsychoEngine pe binary and runtime files",
      execute: async ({ sessionID }) => {
        let text: string
        try {
          const info = await resolveBinary({
            ...(provider.options?.path ? { optionPath: provider.options.path } : {}),
            packageRoot,
            cacheRoot: provider.cacheRoot,
            verify: provider.options?.verifyBinary !== false,
            mayDownload: async () => undefined,
          })
          text = `PsychoEngine ${info.version ?? PINNED_VERSION} is installed and verified at ${info.path}. Restart OpenCode to connect the MCP server.`
        } catch (error) {
          text = error instanceof Error && "code" in error ? error.message : errorText("INSTALL_FAILED", reasonOf(error), "Check connectivity and try /psychoengine-install again.")
        }
        await ctx.session.synthetic({ sessionID, text, description: "PsychoEngine install", resume: false })
      },
    }),
  )
}

export function registerBrowserInstallCommand(ctx: CommandContext, provider: PsychoProvider) {
  return ctx.command.transform((editor) =>
    editor.add({
      name: "psychoengine-browser-install",
      description: "Download and verify Node, Playwright Core and Chromium for PsychoEngine browser authoring",
      execute: async ({ sessionID }) => {
        const binary = provider.binary
        let text: string
        if (binary === undefined) {
          text = errorText("BINARY_MISSING", "No PsychoEngine binary is configured or installed.", "Run /psychoengine-install first.")
        } else {
          const result = await installBrowser(binary.path, engineEnvironment(provider.options ?? {}, binary.root))
          if (result.ok && result.status !== null) {
            const status = result.status
            const component = (name: string, value: { ready: boolean | null; version: string | null }) => `${name} ${value.ready === true ? "ready" : "missing"}${value.version ? ` ${value.version}` : ""}`
            const lines = [
              `PsychoEngine browser runtime ${status.ready === true ? "is ready" : "is incomplete"}.`,
              `- Cache: ${status.cache ?? "unknown"}`,
              `- Node: ${component("node", status.components.node)}`,
              `- Playwright: ${component("playwright", status.components.playwright)}`,
              `- Chromium: ${component("chromium", status.components.chromium)}`,
            ]
            if (status.downloadBytes !== null && status.downloadBytes > 0) lines.push(`- Remaining download: ${status.downloadBytes} bytes`)
            text = lines.join("\n")
          } else {
            text = errorText("BROWSER_UNAVAILABLE", `Could not install the PsychoEngine browser runtime (${shortReason(result.output) ?? "unknown error"}).`, "Run /psychoengine-doctor, then try /psychoengine-browser-install again.")
          }
        }
        await ctx.session.synthetic({ sessionID, text, description: "PsychoEngine browser install", resume: false })
      },
    }),
  )
}
