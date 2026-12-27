import type { Plugin } from "@opencode/plugin"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { errorText, psychoError } from "../constants.js"
import type { Options, ParseResult } from "../options.js"
import { packageRoot } from "../package.js"
import { reasonOf } from "../redact.js"
import { hostOf, type HostCheck, type Report } from "../report.js"
import { buildReport, readReport } from "../report-build.js"
import {
  defaultCacheRoot,
  emptyBrowser,
  emptyDoctor,
  probeVersion,
  probeWebGpu,
  readBrowserStatus,
  readDoctor,
  resolveBinary,
  type BinaryInfo,
  type BrowserStatus,
  type DoctorFacts,
  type PsychoProbe,
} from "./binary.js"
import { engineEnvironment, registerServer, resolveServerEntry, type ServerSource } from "./server.js"

export interface LiveCheck {
  readonly doctor: DoctorFacts
  readonly browser: BrowserStatus
}

function cachedLive(bin: string | undefined, env: Readonly<Record<string, string>>) {
  let value: { at: number; live: LiveCheck } | undefined
  return async (force = false): Promise<LiveCheck> => {
    if (bin === undefined) return { doctor: emptyDoctor(null), browser: emptyBrowser(null) }
    if (!force && value !== undefined && Date.now() - value.at < 5_000) return value.live
    const doctor = await readDoctor(bin, env)
    let browser = await readBrowserStatus(bin, env)
    if (browser.available && browser.ready === true) browser = await probeWebGpu(browser)
    const live: LiveCheck = { doctor, browser }
    value = { at: Date.now(), live }
    return live
  }
}

export interface PsychoProvider {
  readonly options: Options | undefined
  readonly host: HostCheck
  readonly binary: BinaryInfo | undefined
  readonly cacheRoot: string
  readonly report: (unguardedAgents: readonly string[], extraProblems?: readonly string[]) => Promise<Report>
  readonly live: (force?: boolean) => Promise<LiveCheck>
  readonly problems: () => readonly string[]
  readonly dispose: () => Promise<void>
}

export async function createProvider(ctx: Plugin.Context, manifest: Manifest, parsed: ParseResult): Promise<PsychoProvider> {
  const host = hostOf(manifest, ctx.app.version)
  const options = parsed.ok ? parsed.options : undefined
  const level = options?.access ?? "all"
  const cacheRoot = options?.installDir ?? defaultCacheRoot()
  const problems = new Map<string, string>()
  if (!parsed.ok) problems.set("options", parsed.problem)
  const setProblem = (area: string) => (problem: string | undefined) => void (problem ? problems.set(area, problem) : problems.delete(area))

  let binary: BinaryInfo | undefined
  let binaryProblem: string | undefined
  let probe: PsychoProbe | null = null
  let source: ServerSource | undefined

  if (options !== undefined) {
    try {
      binary = await resolveBinary({
        ...(options.path ? { optionPath: options.path } : {}),
        verify: options.verifyBinary,
        packageRoot,
        cacheRoot,
        mayDownload: () => {
          if (level !== "all") {
            throw psychoError(
              "BINARY_MISSING",
              `PsychoEngine is not installed yet, and automatic download is disabled at access "${level}".`,
              "Run /psychoengine-install, then restart OpenCode.",
            )
          }
        },
      })
      probe = await probeVersion(binary.path, engineEnvironment(options, binary.root))
    } catch (error) {
      binaryProblem = error instanceof Error && "code" in error ? error.message : errorText("BINARY_MISSING", reasonOf(error), "Run /psychoengine-install, then restart OpenCode.")
    }
  }

  let entry: { readonly command: readonly string[]; readonly environment: Record<string, string> } | undefined
  if (options !== undefined && binary !== undefined) {
    entry = resolveServerEntry(binary, options, level, binary.root)
  }
  const runtimeMissing = options !== undefined && binary !== undefined && entry === undefined

  const serverRegistration = await registerServer(ctx.mcp, entry, (recorded, problem) => {
    source = recorded
    setProblem("server")(problem)
    // A person's own entry starts without this runtime.
    if (runtimeMissing && recorded === undefined) {
      problems.set(
        "runtime",
        errorText(
          "SERVER_NOT_REGISTERED",
          "Node is missing and OpenCode's runtime is unavailable, so the psychoengine MCP server cannot start.",
          "Install Node.js 20 or newer, or restart OpenCode.",
        ),
      )
    } else {
      problems.delete("runtime")
    }
  })

  const live = cachedLive(binary?.path, engineEnvironment(options ?? {}, binary?.root))

  return {
    options,
    host,
    binary,
    cacheRoot,
    live,
    problems: () => [...(binaryProblem ? [binaryProblem] : []), ...problems.values()],
    report: async (unguardedAgents, extraProblems = []) => {
      const baseBinary = {
        path: binary?.path ?? null,
        version: binary?.version ?? null,
        source: binary?.source ?? null,
        verified: binary?.verified ?? false,
        tested: binary?.tested ?? false,
        supported: binary?.supported ?? false,
      }
      if (options === undefined) {
        return buildReport(manifest, {
          host,
          level,
          binary: baseBinary,
          ...(binaryProblem ? { binaryProblem } : {}),
          ...(source ? { source } : {}),
          unguardedAgents,
          problems: [...problems.values(), ...extraProblems],
        })
      }
      return readReport(manifest, ctx, {
        host,
        level,
        binary: baseBinary,
        ...(binaryProblem ? { binaryProblem } : {}),
        ...(probe ? { probe } : {}),
        ...(source ? { source } : {}),
        unguardedAgents,
        problems: [...problems.values(), ...extraProblems],
        live: () => live(false),
      })
    },
    dispose: async () => {
      await serverRegistration.dispose().catch(() => undefined)
    },
  }
}
