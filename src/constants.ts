export const SERVER_NAME = "psychoengine"
export const PINNED_VERSION = "0.2.2"
export const DEFAULT_READ_ONLY_TOOLS = "scene,project,schema"
export const PLUGIN_PACKAGE = "github:we-the-rebel-alliance/psychoengine-plugin"

type PluginCode =
  | "SERVER_NOT_REGISTERED"
  | "BINARY_MISSING"
  | "BINARY_UNVERIFIED"
  | "UNSUPPORTED_PLATFORM"
  | "STATUS_UNAVAILABLE"
  | "DOCTOR_FAILED"
  | "BROWSER_UNAVAILABLE"
  | "INSTALL_FAILED"

export const errorText = (code: PluginCode, message: string, nextStep: string) => `${code}: ${message} Next step: ${nextStep}`

export function psychoError(code: PluginCode, message: string, nextStep: string) {
  return Object.assign(new Error(errorText(code, message, nextStep)), { code, nextStep })
}
