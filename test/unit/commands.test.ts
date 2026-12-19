import { describe, expect, test } from "vitest"
import { renderDoctor } from "../../src/commands.js"
import type { BrowserStatus, DoctorFacts } from "../../src/provider/binary.js"
import { shortReason } from "../../src/redact.js"

const host = { version: "2.6.4", range: ">=2.5.1 <2.7.0", tested: true }

const doctor: DoctorFacts = {
  ready: true,
  version: "0.2.2",
  mode: "distribution",
  inventory: { verified: true, files: 766 },
  player: { ready: true },
  skillReady: true,
  reason: null,
}

const browser: BrowserStatus = {
  available: true,
  ready: true,
  host: "macos-aarch64",
  components: {
    node: { ready: true, version: "24.24.0" },
    playwright: { ready: true, version: "1.62.1" },
    chromium: { ready: true, version: "151.0.7922.34" },
  },
  webgpu: { available: true, adapter: "apple metal-3", reason: null },
  downloadBytes: 0,
  reason: null,
  cache: "/cache",
  paths: { node: "/n", playwright: "/p", chromium: "/c" },
}

describe("commands and redaction", () => {
  test("renderDoctor handles missing binary and a ready pe doctor with browser and WebGPU", () => {
    const missing = renderDoctor({
      host,
      live: { doctor: { ...doctor, ready: null, inventory: { verified: null, files: null }, player: { ready: null }, skillReady: null }, browser },
      version: null,
      problems: [],
    })
    expect(missing).toContain("/psychoengine-install")

    const running = renderDoctor({
      binary: {
        path: "/bin/pe",
        root: "/pe",
        version: "0.2.2",
        source: "package",
        verified: true,
        tested: true,
        supported: true,
        platform: "darwin-arm64",
      },
      host,
      live: { doctor, browser },
      version: "0.2.2",
      problems: [],
    })
    expect(running).toContain("verified against manifest/psychoengine.json")
    expect(running).toContain("inventory verified (766 files)")
    expect(running).toContain("player ready")
    expect(running).toContain("skill ready")
    expect(running).toContain("node ready 24.24.0")
    expect(running).toContain("playwright ready 1.62.1")
    expect(running).toContain("chromium ready 151.0.7922.34")
    expect(running).toContain("WebGPU: available (apple metal-3)")
  })

  test("renderDoctor reports unavailable doctor and browser states with next steps", () => {
    const failedDoctor = renderDoctor({
      binary: { path: "/bin/pe", root: "/pe", version: "0.2.2", source: "package", verified: true, tested: true, supported: true, platform: "darwin-arm64" },
      host,
      live: { doctor: { ...doctor, ready: null, inventory: { verified: null, files: null }, player: { ready: null }, skillReady: null, reason: "pe doctor failed" }, browser },
      version: "0.2.2",
      problems: ["OPTIONS_INVALID: test. Next step: fix."],
    })
    expect(failedDoctor).toContain("Doctor: unavailable (pe doctor failed)")
    expect(failedDoctor).toContain("Problems:")

    const incomplete = renderDoctor({
      binary: { path: "/bin/pe", root: "/pe", version: "0.2.2", source: "package", verified: true, tested: true, supported: true, platform: "darwin-arm64" },
      host,
      live: {
        doctor,
        browser: {
          ...browser,
          available: true,
          ready: false,
          components: { node: { ready: true, version: "24.24.0" }, playwright: { ready: true, version: "1.62.1" }, chromium: { ready: false, version: null } },
          webgpu: { available: false, adapter: null, reason: "probe failed" },
          downloadBytes: 1024,
        },
      },
      version: "0.2.2",
      problems: [],
    })
    expect(incomplete).toContain("chromium missing")
    expect(incomplete).toContain("WebGPU: unavailable (probe failed)")
    expect(incomplete).toContain("/psychoengine-browser-install")
    expect(incomplete).toContain("1024 bytes to download")

    const unavailable = renderDoctor({
      binary: { path: "/bin/pe", root: "/pe", version: "0.2.2", source: "package", verified: true, tested: true, supported: true, platform: "darwin-arm64" },
      host,
      live: { doctor, browser: { ...browser, available: false, ready: null, reason: "pe browser status failed" } },
      version: "0.2.2",
      problems: [],
    })
    expect(unavailable).toContain("Browser: unavailable (pe browser status failed)")
  })

  test("shortReason strips URL queries, tokens and controls", () => {
    const auth = ["Bea", "rer ", "fixtureValue9988"].join("")
    const out = shortReason(`${auth} failed at https://example.com/file?${"token"}=abc\nline2`)
    expect(out).not.toContain("fixtureValue9988")
    expect(out).not.toContain("abc")
    expect(out).not.toContain("\n")
    expect(shortReason("")).toBeUndefined()
  })
})
