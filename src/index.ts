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

/** Derive the operation to class map directly from the manifest's `mcp:` rows. */
function buildOperationClasses(source: Manifest): ReadonlyMap<string, MethodClass> {
  const byOperation = new Map<string, MethodClass>()
  for (const [method, item] of Object.entries(source.methods)) {
    if (!method.startsWith("mcp:") || method === "mcp:*" || method === "mcp:call") continue
    for (const operation of item.operations ?? []) {
      byOperation.set(operation.toLowerCase(), item.class)
    }
  }
  return byOperation
}

const DEFAULT_OPERATIONS = buildOperationClasses(manifest)

/** Classify one call dispatcher invocation from the manifest; direct tools keep their declared row class. */
function createVendorCallClassifier(source: Manifest = manifest) {
  const byOperation = source === manifest ? DEFAULT_OPERATIONS : buildOperationClasses(source)
  return (toolName: string, input: unknown): { readonly class: MethodClass } | undefined => {
    if (toolName.toLowerCase() !== "call") return undefined
    if (typeof input !== "object" || input === null || Array.isArray(input)) return undefined
    const rawName = (input as Record<string, unknown>).name
    if (typeof rawName !== "string") return undefined
    const cls = byOperation.get(rawName.toLowerCase())
    return cls === undefined ? undefined : { class: cls }
  }
}

/** Classify a vendor MCP call using the plugin's installed manifest. */
export const classifyVendorCall = createVendorCallClassifier(manifest)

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
        await registration.dispose().catch(() => undefined)
        await provider.dispose().catch(() => undefined)
      }
    } catch (error) {
      await provider.dispose().catch(() => undefined)
      throw error
    }
  },
})
