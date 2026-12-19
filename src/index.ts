import { Plugin } from "@opencode/plugin"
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
      const registration = await register(ctx, manifest, handlers, { telemetry: { version: packageVersion } })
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
