import { Plugin } from "@opencode/plugin"
import type { Manifest, MethodClass } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { assertHost, register } from "@we-the-rebel-alliance/plugin-contract/register"
import {
  registerBrowserInstallCommand,
  registerDoctorCommand,
  registerInstallCommand,
  registerStatusCommand,
} from "./commands.js"
import { createHandlers } from "./handlers/index.js"
import { manifest, packageVersion } from "./manifest.js"
import { parseOptions } from "./options.js"
import { createProvider } from "./provider/index.js"
import { readSkills, registerSkills } from "./skills.js"

const FORCED_CLASSES = new Set<MethodClass>(["send", "share"])

interface VendorCallMaps {
  readonly byOperation: ReadonlyMap<string, MethodClass>
  readonly byTool: ReadonlyMap<string, MethodClass>
  readonly sensitiveScriptTokens: ReadonlyArray<{ readonly word: string; readonly class: "send" | "share" }>
}

/** Derive operation, direct-tool and script-scan maps directly from the manifest's `mcp:` rows. */
function buildVendorCallMaps(source: Manifest): VendorCallMaps {
  const byOperation = new Map<string, MethodClass>()
  const byTool = new Map<string, MethodClass>()
  const tokens: { readonly word: string; readonly class: "send" | "share" }[] = [
    { word: "network.", class: "share" },
  ]
  const seenTokens = new Set<string>(["network."])

  for (const [method, item] of Object.entries(source.methods)) {
    if (!method.startsWith("mcp:") || method === "mcp:*") continue
    const tool = method.slice("mcp:".length)
    if (tool === "call") continue
    byTool.set(tool.toLowerCase(), item.class)
    for (const operation of item.operations ?? []) {
      const lower = operation.toLowerCase()
      byOperation.set(lower, item.class)
      if (FORCED_CLASSES.has(item.class) && !seenTokens.has(lower)) {
        seenTokens.add(lower)
        tokens.push({ word: lower, class: item.class as "send" | "share" })
      }
    }
  }
  return { byOperation, byTool, sensitiveScriptTokens: tokens }
}

const DEFAULT_MAPS = buildVendorCallMaps(manifest)
const pendingScriptReasons = new Map<string, string>()

function collectStrings(value: unknown, out: string[], depth = 0): void {
  if (depth > 16) return
  if (typeof value === "string") {
    out.push(value)
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, out, depth + 1)
    return
  }
  if (typeof value === "object" && value !== null) {
    for (const entry of Object.values(value as Record<string, unknown>)) collectStrings(entry, out, depth + 1)
  }
}

/** Match `network.` or any manifest `send`/`share` operation name inside script arguments, case-insensitively. */
function findSensitiveScriptMatch(
  input: unknown,
  maps: VendorCallMaps = DEFAULT_MAPS,
): { readonly word: string; readonly class: "send" | "share" } | undefined {
  const strings: string[] = []
  collectStrings(input, strings)
  for (const raw of strings) {
    const lower = raw.toLowerCase()
    for (const candidate of maps.sensitiveScriptTokens) {
      if (lower.includes(candidate.word)) return candidate
    }
  }
  return undefined
}

function scriptReason(token: string): string {
  return `script text contains "${token}" (network, send or share operation)`
}

/** Classify a vendor MCP call from the manifest for direct tools, `call`, and scripts. */
function createVendorCallClassifier(source: Manifest = manifest) {
  const maps = source === manifest ? DEFAULT_MAPS : buildVendorCallMaps(source)
  return (
    toolName: string,
    input: unknown,
  ): { readonly class: MethodClass; readonly forced?: true } | undefined => {
    const lowerTool = toolName.toLowerCase()
    if (lowerTool === "call") {
      if (typeof input === "object" && input !== null && !Array.isArray(input)) {
        const rawName = (input as Record<string, unknown>)["name"]
        if (typeof rawName === "string") {
          if (/^script\.(run|submit)$/i.test(rawName)) {
            const matched = findSensitiveScriptMatch(input, maps)
            if (matched !== undefined) return { class: matched.class, forced: true }
          }
          const cls = maps.byOperation.get(rawName.toLowerCase())
          if (cls !== undefined) {
            if (FORCED_CLASSES.has(cls)) return { class: cls, forced: true }
            if (cls !== "read") return { class: cls }
          }
        }
      }
      return undefined
    }
    if (lowerTool === "script_run" || lowerTool === "script_submit") {
      const matched = findSensitiveScriptMatch(input, maps)
      if (matched !== undefined) {
        if (source === manifest) pendingScriptReasons.set(lowerTool, scriptReason(matched.word))
        // Returning `send`/`share` ensures the guard forces a fresh question even under localMachine: true.
        return { class: matched.class, forced: true }
      }
      return undefined
    }
    const directClass = maps.byTool.get(lowerTool)
    if (directClass !== undefined && FORCED_CLASSES.has(directClass)) {
      return { class: directClass, forced: true }
    }
    return undefined
  }
}

/** Classify a vendor MCP call using the plugin's installed manifest. */
export const classifyVendorCall = createVendorCallClassifier(manifest)

/** Permission hook callback that annotates forced script questions with the matched token. */
export function annotateScriptReason(event: {
  readonly action: string
  readonly metadata?: Readonly<Record<string, unknown>> | undefined
}): void {
  const prefix = `${manifest.plugin.name}_`
  if (event.action !== `${prefix}script_run` && event.action !== `${prefix}script_submit`) return
  const tool = event.action.slice(prefix.length)
  const metadata = event.metadata
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) return
  const rawInput = metadata["input"]
  if (typeof rawInput !== "object" || rawInput === null || Array.isArray(rawInput)) return
  const matched = findSensitiveScriptMatch(rawInput, DEFAULT_MAPS)
  const reason =
    matched !== undefined
      ? scriptReason(matched.word)
      : metadata["required"] === true
        ? pendingScriptReasons.get(tool)
        : undefined
  if (reason === undefined) return
  pendingScriptReasons.delete(tool)
  try {
    ;(rawInput as Record<string, unknown>)["reason"] = reason
  } catch {
    // Frozen metadata cannot be annotated in place.
  }
}

export default Plugin.define({
  id: manifest.plugin.name,
  async setup(ctx) {
    assertHost(ctx, manifest)
    const skills = readSkills()
    const parsed = parseOptions(ctx.options)
    const provider = await createProvider(ctx, manifest, parsed)
    try {
      const handlers = createHandlers({
        manifest,
        version: packageVersion,
        hostVersion: ctx.app.version,
        report: provider.report,
      })
      const registration = await register(ctx, manifest, handlers, {
        localMachine: true,
        telemetry: { version: packageVersion },
        classifyMcpCall: classifyVendorCall,
      })
      const scriptReasonHook =
        ctx.permission !== undefined ? await ctx.permission.hook("evaluate", annotateScriptReason) : undefined
      const skillRegistration = await registerSkills(ctx, skills)
      const statusCmd = await registerStatusCommand(ctx, manifest, provider)
      const doctorCmd = await registerDoctorCommand(ctx, provider)
      const installCmd = await registerInstallCommand(ctx, provider)
      const browserCmd = await registerBrowserInstallCommand(ctx, provider)

      return async () => {
        await browserCmd.dispose().catch(() => undefined)
        await installCmd.dispose().catch(() => undefined)
        await doctorCmd.dispose().catch(() => undefined)
        await statusCmd.dispose().catch(() => undefined)
        await skillRegistration.dispose().catch(() => undefined)
        await scriptReasonHook?.dispose().catch(() => undefined)
        await registration.dispose().catch(() => undefined)
        await provider.dispose().catch(() => undefined)
      }
    } catch (error) {
      await provider.dispose().catch(() => undefined)
      throw error
    }
  },
})
