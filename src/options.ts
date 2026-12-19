import { ACCESS_LEVELS, type AccessLevel } from "@we-the-rebel-alliance/plugin-contract/access"

export interface Options {
  readonly path?: string
  readonly verifyBinary: boolean
  readonly installDir?: string
  readonly stateDir?: string
  readonly browserCacheDir?: string
  readonly projectRoot?: string
  readonly session?: string
  readonly tools?: string
  readonly noOutputSchema: boolean
  readonly allowUntestedHost: boolean
  readonly access: AccessLevel
}

export type ParseResult = { readonly ok: true; readonly options: Options } | { readonly ok: false; readonly problem: string }

const EXAMPLE = `"plugins": [{ "package": "github:we-the-rebel-alliance/psychoengine-plugin", "options": { "access": "all" } }]`
const ACCEPTED = [
  "access",
  "allowUntestedHost",
  "path",
  "verifyBinary",
  "installDir",
  "stateDir",
  "browserCacheDir",
  "projectRoot",
  "session",
  "tools",
  "noOutputSchema",
] as const
const SESSION_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/
const TOOLS = /^[A-Za-z0-9_*.-]+(?:,[A-Za-z0-9_*.-]+)*$/

const invalid = (problem: string) => new Error(`OPTIONS_INVALID: ${problem}. Next step: fix the plugin options in opencode.json, for example ${EXAMPLE}.`)

const describe = (value: unknown) =>
  value === null ? "null" : Array.isArray(value) ? "an array" : typeof value === "string" ? JSON.stringify(value) : typeof value === "object" ? "an object" : String(value)

const directory = (name: string, value: unknown): string | undefined => {
  if (value === undefined) return undefined
  if (typeof value !== "string" || value.trim() === "") throw invalid(`The option "${name}" must be a directory path, found ${describe(value)}`)
  return value.trim()
}

export function parseOptions(raw: unknown): ParseResult {
  const defaults: Options = {
    verifyBinary: true,
    noOutputSchema: false,
    allowUntestedHost: false,
    access: "all",
  }
  try {
    if (raw === undefined || raw === null) return { ok: true, options: defaults }
    if (typeof raw !== "object" || Array.isArray(raw)) throw invalid(`The plugin options must be an object, found ${describe(raw)}`)
    const input = raw as Record<string, unknown>
    for (const key of Object.keys(input)) {
      if (!(ACCEPTED as readonly string[]).includes(key)) {
        throw invalid(`Unknown option "${key}". Accepted options: ${ACCEPTED.map((name) => `"${name}"`).join(", ")}`)
      }
    }
    const {
      path,
      verifyBinary = true,
      installDir,
      stateDir,
      browserCacheDir,
      projectRoot,
      session,
      tools,
      noOutputSchema = false,
      allowUntestedHost = false,
      access = "all",
    } = input
    if (path !== undefined && (typeof path !== "string" || path.trim() === "")) {
      throw invalid(`The option "path" must be a file path, found ${describe(path)}`)
    }
    if (typeof verifyBinary !== "boolean") throw invalid(`The option "verifyBinary" must be true or false, found ${describe(verifyBinary)}`)
    const resolvedInstall = directory("installDir", installDir)
    const resolvedState = directory("stateDir", stateDir)
    const resolvedBrowser = directory("browserCacheDir", browserCacheDir)
    const resolvedProject = directory("projectRoot", projectRoot)
    if (session !== undefined && (typeof session !== "string" || !SESSION_NAME.test(session))) {
      throw invalid(`The option "session" must be 1-128 characters of [A-Za-z0-9._-] starting with a letter, digit or underscore, found ${describe(session)}`)
    }
    if (tools !== undefined && (typeof tools !== "string" || !TOOLS.test(tools))) {
      throw invalid(`The option "tools" must be comma-separated domain names such as "scene,project", found ${describe(tools)}`)
    }
    if (typeof noOutputSchema !== "boolean") throw invalid(`The option "noOutputSchema" must be true or false, found ${describe(noOutputSchema)}`)
    if (typeof allowUntestedHost !== "boolean") throw invalid(`The option "allowUntestedHost" must be true or false, found ${describe(allowUntestedHost)}`)
    if (typeof access !== "string" || !(ACCESS_LEVELS as readonly string[]).includes(access)) {
      throw invalid(`The option "access" must be ${ACCESS_LEVELS.map((value) => `"${value}"`).join(", ")}, found ${describe(access)}`)
    }
    return {
      ok: true,
      options: {
        ...(typeof path === "string" ? { path: path.trim() } : {}),
        verifyBinary,
        ...(resolvedInstall === undefined ? {} : { installDir: resolvedInstall }),
        ...(resolvedState === undefined ? {} : { stateDir: resolvedState }),
        ...(resolvedBrowser === undefined ? {} : { browserCacheDir: resolvedBrowser }),
        ...(resolvedProject === undefined ? {} : { projectRoot: resolvedProject }),
        ...(typeof session === "string" ? { session } : {}),
        ...(typeof tools === "string" ? { tools } : {}),
        noOutputSchema,
        allowUntestedHost,
        access: access as AccessLevel,
      },
    }
  } catch (error) {
    const message = (error as Error).message.replace(/^OPTIONS_INVALID: /, "").split(" Next step: ")[0] ?? "the plugin options could not be read."
    return { ok: false, problem: `OPTIONS_INVALID: ${message} Next step: fix the plugin options in opencode.json, then restart OpenCode.` }
  }
}
