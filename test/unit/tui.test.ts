import { describe, expect, test } from "vitest"
import { setupView, viewMessage } from "../../src/tui.js"
import { buildReport } from "../../src/report-build.js"
import { manifest } from "../../src/manifest.js"

describe("tui view", () => {
  test("formats report output and rpc error cleanly", () => {
    const status = buildReport(manifest, {
      host: { version: "2.6.4", range: ">=2.5.1 <2.7.0", tested: true },
      level: "all",
      binary: { path: "/bin/pe", version: "0.2.2", source: "package", verified: true, tested: true, supported: true },
      server: { status: "connected" },
      tools: [],
      unguardedAgents: [],
    })
    expect(viewMessage({ status })).toContain("r refresh · esc close")
    expect(viewMessage({ status })).toContain("Connection: connected")
    expect(viewMessage({ error: { type: "rpc.unavailable" } })).toContain("STATUS_UNAVAILABLE")
    expect(viewMessage({ error: { type: "unavailable", message: "down", data: { nextStep: "restart" } } })).toContain("Next step: restart")
  })

  test("registers global psychoengine.status command", () => {
    const commands: string[] = []
    const dispose = setupView({
      location: { directory: "/tmp" } as never,
      client: { rpc: () => ({ report: async () => ({}) }) } as never,
      data: { on: () => () => undefined } as never,
      ui: { dialog: { alert: async () => undefined, set: () => undefined, clear: () => undefined } },
      keymap: {
        layer: (fn: () => { commands: readonly { id: string }[] }) => {
          for (const cmd of fn().commands) commands.push(cmd.id)
        },
      } as never,
    })
    expect(commands).toEqual(["psychoengine.status", "psychoengine.status.refresh"])
    dispose()
  })
})
