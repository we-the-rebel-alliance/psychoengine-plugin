import { readFileSync } from "node:fs"
import { join } from "node:path"
import { packageRoot } from "./package.js"

const { version } = JSON.parse(readFileSync(join(packageRoot, "package.json"), "utf8")) as { readonly version: string }
export const VERSION: string = version
