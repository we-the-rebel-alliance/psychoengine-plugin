import { Plugin } from "@opencode/plugin/tui"
import { createSignal } from "solid-js"
import { errorText, SERVER_NAME } from "./constants.js"
import { shortReason } from "./redact.js"
import { formatReport, ReportRpc, type Report } from "./report.js"

const TUI_ID = "psychoengine.tui"
const TITLE = "PsychoEngine status"
const KEYS = "r refresh · esc close"

type Context = Plugin.Context

export function viewMessage(result: { readonly status: Report } | { readonly error: unknown }) {
  return `${reportOf(result)}\n\n${KEYS}`
}

function reportOf(result: { readonly status: Report } | { readonly error: unknown }) {
  if ("status" in result) return formatReport(result.status).split("\n").slice(1).join("\n")
  const { error } = result
  const type = typeof error === "object" && error !== null && "type" in error ? error.type : undefined
  if (type === "unavailable") {
    const { message, data } = error as { message?: unknown; data?: { nextStep?: unknown } }
    if (typeof message === "string" && typeof data?.nextStep === "string") return `${message} Next step: ${data.nextStep}`
  }
  if (type === "rpc.unavailable" || type === "rpc.method_not_found") {
    return errorText("STATUS_UNAVAILABLE", "The PsychoEngine plugin is not running on this OpenCode server.", "Run /plugins to see why it did not start.")
  }
  const reason = shortReason(typeof error === "object" && error !== null && "message" in error ? String(error.message) : String(error))
  return errorText("STATUS_UNAVAILABLE", `Could not read PsychoEngine's status${reason ? ` (${reason})` : ""}.`, "Restart OpenCode, then run /psychoengine again.")
}

interface ViewContext {
  readonly location: Context["location"]
  readonly client: Pick<Context["client"], "rpc">
  readonly data: Pick<Context["data"], "on">
  readonly ui: { readonly dialog: Pick<Context["ui"]["dialog"], "alert" | "set" | "clear"> }
  readonly keymap: Pick<Context["keymap"], "layer">
}

export function setupView(context: ViewContext) {
  let open: number | undefined
  let latest = 0
  let stops: (() => void)[] = []
  const unsubscribe = () => {
    for (const stop of stops.splice(0)) stop()
  }
  const subscribe = () => {
    if (stops.length) return
    stops = [
      context.data.on("mcp.status.changed", (event) => {
        if (event.data.server === SERVER_NAME) refresh()
      }),
      context.data.on("server.connected", refresh),
      context.data.on("agent.updated", refresh),
    ]
  }
  const [shown, setShown] = createSignal(false)
  const show = async (refresh: boolean) => {
    if (refresh && open === undefined) return
    const request = ++latest
    const location = context.location
    const result = await context.client
      .rpc(ReportRpc)
      .report({}, location ? { location } : {})
      .then((status) => ({ status: status as Report }), (error: unknown) => ({ error }))
    if (request !== latest || (refresh && open === undefined)) return
    open = request
    setShown(true)
    subscribe()
    void context.ui.dialog.alert({ title: TITLE, message: viewMessage(result) }).then(() => {
      if (open !== request) return
      open = undefined
      setShown(false)
      unsubscribe()
    })
    context.ui.dialog.set({ size: "large" })
  }
  const refresh = () => void show(true)

  context.keymap.layer(() => ({
    mode: "global",
    commands: [
      {
        id: "psychoengine.status",
        title: "PsychoEngine: Status",
        description: "Binary, pe doctor, browser and WebGPU state, tools and next step for PsychoEngine",
        group: "PsychoEngine",
        palette: true,
        slash: { name: "psychoengine" },
        run: () => show(false),
      },
      { id: "psychoengine.status.refresh", title: "Refresh PsychoEngine status", group: "PsychoEngine", bind: "r", enabled: shown, run: refresh },
    ],
  }))
  return () => {
    unsubscribe()
    if (open === undefined) return
    open = undefined
    setShown(false)
    context.ui.dialog.clear()
  }
}

export default Plugin.define({ id: TUI_ID, setup: setupView })
