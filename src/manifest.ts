import { readFileSync } from "node:fs"
import { join } from "node:path"
import { checkManifest, type Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import { packageRoot } from "./package.js"

const installed = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as {
  readonly version: unknown
  readonly capabilities: unknown
}

if (typeof installed.version !== "string") {
  throw new Error("OPTIONS_INVALID: package.json has no version. Next step: fix package.json.")
}

const checked = checkManifest(installed.capabilities)
if (!checked.ok) {
  throw new Error(`OPTIONS_INVALID: capabilities does not validate: ${checked.problems.join("; ")}. Next step: fix capabilities in package.json.`)
}

export const manifest: Manifest = checked.value
export const packageVersion: string = installed.version
