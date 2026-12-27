import type { Plugin } from "@opencode/plugin"
import type { AccessLevel } from "@we-the-rebel-alliance/plugin-contract/access"
import { join } from "node:path"
import { DEFAULT_READ_ONLY_TOOLS, errorText, SERVER_NAME } from "../constants.js"
import type { Options } from "../options.js"
import { packageRoot } from "../package.js"
import { reasonOf } from "../redact.js"
import type { BinaryInfo } from "./binary.js"
import { resolveScriptRuntime, type RuntimeDeps } from "./runtime.js"

const wrapperPath = () => join(packageRoot, "bin", "mcp.mjs")

export function serverCommand(
  info: BinaryInfo,
  options: { readonly session?: string; readonly tools?: string; readonly noOutputSchema?: boolean; readonly projectRoot?: string },
  access: AccessLevel,
): string[] {
  const pinned =
    info.pinnedPeSha256 !== undefined && info.pinnedDistributionSha256 !== undefined && info.pinnedPlayerSha256 !== undefined
      ? ["--pinned", info.pinnedPeSha256, info.pinnedDistributionSha256, info.pinnedPlayerSha256]
      : []
  const args = ["mcp"]
  if (options.session !== undefined) args.push("--session", options.session)
  const tools = options.tools ?? (access === "read-only" ? DEFAULT_READ_ONLY_TOOLS : undefined)
  if (tools === "*") args.push("--direct")
  else if (tools !== undefined) args.push("--tools", tools)
  if (options.noOutputSchema) args.push("--no-output-schema")
  if (access === "read-only") args.push("--grants", "read")
  if (options.projectRoot !== undefined) args.push("--root", options.projectRoot)
  return [wrapperPath(), ...pinned, info.path, ...args]
}

export function engineEnvironment(options: Pick<Options, "stateDir" | "browserCacheDir">, root?: string | null): Record<string, string> {
  return {
    ...(root ? { ENGINE_HOME: root } : {}),
    ...(options.stateDir !== undefined ? { ENGINE_STATE: options.stateDir } : {}),
    ...(options.browserCacheDir !== undefined ? { PSYCHOENGINE_BROWSER_CACHE: options.browserCacheDir } : {}),
  }
}

export function resolveServerEntry(
  info: BinaryInfo,
  options: Options,
  access: AccessLevel,
  root?: string | null,
  deps?: RuntimeDeps,
): { readonly command: readonly string[]; readonly environment: Record<string, string> } | undefined {
  const [, ...args] = serverCommand(info, options, access)
  const runtime = resolveScriptRuntime(wrapperPath(), args, deps)
  if (runtime === undefined) return undefined
  return {
    command: runtime.command,
    environment: { ...engineEnvironment(options, root), ...runtime.environment },
  }
}

const commandText = (command: readonly string[]) => command.join(" ")

export type ServerSource =
  | { readonly type: "plugin"; readonly command: string }
  | { readonly type: "adopted"; readonly command: string }
  | { readonly type: "conflict"; readonly command: string; readonly expected: string }

function owned(command: unknown): boolean {
  if (!Array.isArray(command) || command.length < 2) return false
  const parts = command.filter((part): part is string => typeof part === "string")
  if (parts.length !== command.length) return false
  if (parts.some((part) => /[/\\]psychoengine-plugin[/\\]bin[/\\]mcp\.mjs$/.test(part))) return true
  const mcpIndex = parts.indexOf("mcp")
  if (mcpIndex <= 0) return false
  const program = parts[mcpIndex - 1] ?? ""
  return /(^|[/\\])pe(\.exe)?$/.test(program)
}

export function registerServer(
  mcp: Pick<Plugin.Context["mcp"], "transform">,
  entry: { readonly command: readonly string[]; readonly environment: Record<string, string> } | undefined,
  record: (source: ServerSource | undefined, problem?: string) => void,
) {
  return mcp.transform((editor) => {
    try {
      const existing = editor.get(SERVER_NAME)
      if (existing === undefined) {
        if (entry === undefined) return record(undefined)
        editor.set(SERVER_NAME, { type: "local", command: [...entry.command], environment: { ...entry.environment } })
        return record({ type: "plugin", command: commandText(entry.command) })
      }
      if (existing.type !== "local") {
        return record({
          type: "conflict",
          command: existing.type,
          expected: entry === undefined ? "the pinned pe binary" : commandText(entry.command),
        })
      }
      if (!owned(existing.command)) {
        return record({
          type: "conflict",
          command: commandText(existing.command.filter((part): part is string => typeof part === "string")),
          expected: entry === undefined ? "the pinned pe binary" : commandText(entry.command),
        })
      }
      if (entry === undefined) {
        return record({ type: "adopted", command: commandText(existing.command.filter((part): part is string => typeof part === "string")) })
      }
      editor.update(SERVER_NAME, (config) => {
        if (config.type !== "local") return
        config.command = [...entry.command]
        const environment =
          config.environment !== null && typeof config.environment === "object" && !Array.isArray(config.environment) ? config.environment : {}
        config.environment = { ...environment, ...entry.environment }
      })
      record({ type: "adopted", command: commandText(entry.command) })
    } catch (error) {
      record(undefined, errorText("SERVER_NOT_REGISTERED", `The ${SERVER_NAME} MCP server could not be registered (${reasonOf(error)}).`, "Restart OpenCode."))
    }
  })
}
