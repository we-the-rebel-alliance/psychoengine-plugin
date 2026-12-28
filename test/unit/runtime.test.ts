import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { devNull, homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { createHandlers } from "../../src/handlers/index.js"
import { manifest } from "../../src/manifest.js"
import { buildReport, readReport } from "../../src/report-build.js"

const root = fileURLToPath(new URL("../../", import.meta.url))
const wrapper = join(root, "bin", "mcp.mjs")

function runtimeBinary(): { readonly path: string; readonly env: Record<string, string>; readonly flags: string[] } {
  const oc = join(homedir(), "oc267", "bin", "opencode")
  const flags = [`--config=${devNull}`, "--no-env-file", "--no-install"]
  if (existsSync(oc)) return { path: oc, env: { BUN_BE_BUN: "1" }, flags }
  return { path: process.execPath, env: {}, flags: process.execPath.toLowerCase().includes("bun") ? flags : [] }
}

describe("bin/mcp.mjs runtime isolation and honest status", () => {
  test("strips BUN_BE_BUN, ignores cwd bunfig/.env, and refuses tampered binaries", () => {
    const dir = mkdtempSync(join(tmpdir(), "pe-runtime-"))
    try {
      mkdirSync(join(dir, "bin"), { recursive: true })
      mkdirSync(join(dir, "target", "client"), { recursive: true })
      writeFileSync(join(dir, "preload.js"), 'process.stdout.write("PRELOAD_LEAKED\\n")\n')
      writeFileSync(join(dir, "bunfig.toml"), 'preload = ["./preload.js"]\n')
      writeFileSync(join(dir, ".env"), "DOTENV_SECRET=LEAKED\n")

      const fakePe = join(dir, "bin", "pe")
      const script = [
        "#!/bin/sh",
        'echo "BUN_BE_BUN=$BUN_BE_BUN"',
        'echo "DOTENV_SECRET=$DOTENV_SECRET"',
        'echo "ARGS=$*"',
      ].join("\n")
      const distText = "{}\n"
      const wasmText = "wasm"
      writeFileSync(fakePe, script)
      writeFileSync(join(dir, "distribution.json"), distText)
      writeFileSync(join(dir, "target", "client", "player_bg.wasm"), wasmText)
      chmodSync(fakePe, 0o755)

      const peSha = createHash("sha256").update(script).digest("hex")
      const distSha = createHash("sha256").update(distText).digest("hex")
      const wasmSha = createHash("sha256").update(wasmText).digest("hex")
      const rt = runtimeBinary()

      const ok = spawnSync(rt.path, [...rt.flags, wrapper, "--pinned", peSha, distSha, wasmSha, fakePe, "mcp"], {
        cwd: dir,
        env: { PATH: "/nonexistent", HOME: dir, XDG_DATA_HOME: join(dir, "data"), ...rt.env },
        encoding: "utf8",
        timeout: 15_000,
      })
      expect(ok.status, ok.stderr).toBe(0)
      expect(ok.stdout).not.toContain("PRELOAD_LEAKED")
      expect(ok.stdout).toContain("BUN_BE_BUN=\n")
      expect(ok.stdout).toContain("DOTENV_SECRET=\n")

      writeFileSync(fakePe, `${script}\n# tampered\n`)
      chmodSync(fakePe, 0o755)
      const bad = spawnSync(rt.path, [...rt.flags, wrapper, "--pinned", peSha, distSha, wasmSha, fakePe, "mcp"], {
        cwd: dir,
        env: { PATH: "/nonexistent", HOME: dir, XDG_DATA_HOME: join(dir, "data"), ...rt.env },
        encoding: "utf8",
        timeout: 15_000,
      })
      expect(bad.status).toBe(78)
      expect(bad.stderr).toContain("BINARY_UNVERIFIED")
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test("status reports failed and pending MCP servers honestly", async () => {
    const failed = await readReport(
      manifest,
      {
        mcp: { list: async () => ({ data: [{ name: "psychoengine", status: { status: "failed", error: "env: node: No such file or directory" } }] }) as never },
        tool: { list: async () => [] as never },
      },
      {
        host: { version: "2.6.7", range: "2.6.7", tested: true },
        level: "all",
        binary: { path: "/bin/pe", version: "0.2.2", source: "package", verified: true, tested: true, supported: true },
        unguardedAgents: [],
        live: async () => ({
          doctor: { ready: true, version: "0.2.2", mode: "distribution", inventory: { verified: true, files: 1 }, player: { ready: true }, skillReady: true, reason: null },
          browser: { available: false, ready: null, host: null, components: { node: { ready: null, version: null }, playwright: { ready: null, version: null }, chromium: { ready: null, version: null } }, webgpu: { available: null, adapter: null, reason: null }, downloadBytes: null, reason: null, cache: "/c", paths: { node: null, playwright: null, chromium: null } },
        }),
      },
    )
    expect(failed.state).toBe("failed")
    expect(failed.problems.some((p) => p.includes("env: node: No such file or directory"))).toBe(true)

    const failedHandlers = createHandlers({ manifest, version: "0.0.0-beta.4", hostVersion: "2.6.7", report: async () => failed })
    const failedStatus = (await failedHandlers.status!.run({}, { unguardedAgents: async () => ({ ok: true as const, agents: [] }) } as never)) as Record<string, unknown>
    expect(failedStatus.state).toBe("error")
    expect(String(failedStatus.nextStep)).toContain("env: node: No such file or directory")

    const pending = buildReport(manifest, {
      host: { version: "2.6.7", range: "2.6.7", tested: true },
      level: "all",
      binary: { path: "/bin/pe", version: "0.2.2", source: "package", verified: true, tested: true, supported: true },
      server: { status: "pending" },
      unguardedAgents: [],
    })
    expect(pending.state).toBe("connecting")
    expect(pending.problems).toContain("the server is still connecting")
    expect(pending.nextStep).toBe("Ask again in a few seconds; if this stays, check whether another plugin removes the psychoengine server.")
    const pendingHandlers = createHandlers({ manifest, version: "0.0.0-beta.4", hostVersion: "2.6.7", report: async () => pending })
    const pendingStatus = (await pendingHandlers.status!.run({}, { unguardedAgents: async () => ({ ok: true as const, agents: [] }) } as never)) as Record<string, unknown>
    expect(pendingStatus.state).toBe("error")
    expect(pendingStatus.nextStep).toBe("Ask again in a few seconds; if this stays, check whether another plugin removes the psychoengine server.")

    const missing = buildReport(manifest, {
      host: { version: "2.6.7", range: "2.6.7", tested: true },
      level: "all",
      binary: { path: "/bin/pe", version: "0.2.2", source: "package", verified: true, tested: true, supported: true },
      problems: ["SERVER_NOT_REGISTERED: Node is missing and OpenCode's runtime is unavailable, so the psychoengine MCP server cannot start. Next step: Install Node.js 20 or newer, or restart OpenCode."],
      unguardedAgents: [],
    })
    expect(missing.nextStep).toMatch(/^Node is missing .* Install Node\.js 20 or newer, or restart OpenCode\.$/)

    const longFailed = buildReport(manifest, {
      host: { version: "2.6.7", range: "2.6.7", tested: true },
      level: "all",
      binary: { path: "/bin/pe", version: "0.2.2", source: "package", verified: true, tested: true, supported: true },
      server: { status: "failed", error: "Connection closed: the program said something long. ".repeat(6) },
      unguardedAgents: [],
    })
    expect(longFailed.nextStep).toMatch(/^the psychoengine MCP server failed \(Connection closed.*…\)\. Run \/psychoengine-doctor\.$/)
    expect(longFailed.nextStep.length).toBeLessThanOrEqual(160)
  })

  test("a registered server that OpenCode does not list yet is still connecting", async () => {
    const read = (problems: readonly string[] = []) => readReport(
      manifest,
      {
        mcp: { list: async () => ({ data: [] }) as never },
        tool: { list: async () => [] as never },
      },
      {
        host: { version: "2.6.7", range: "2.6.7", tested: true },
        level: "all",
        binary: { path: "/bin/pe", version: "0.2.2", source: "package", verified: true, tested: true, supported: true },
        unguardedAgents: [],
        problems,
        live: async () => ({
          doctor: { ready: true, version: "0.2.2", mode: "distribution", inventory: { verified: true, files: 1 }, player: { ready: true }, skillReady: true, reason: null },
          browser: { available: false, ready: null, host: null, components: { node: { ready: null, version: null }, playwright: { ready: null, version: null }, chromium: { ready: null, version: null } }, webgpu: { available: null, adapter: null, reason: null }, downloadBytes: null, reason: null, cache: "/c", paths: { node: null, playwright: null, chromium: null } },
        }),
      },
    )
    const report = await read()
    const handlers = createHandlers({ manifest, version: "0.0.0-beta.4", hostVersion: "2.6.7", report: async () => report })
    const status = await handlers.status!.run({}, { unguardedAgents: async () => ({ ok: true as const, agents: [] }) } as never)
    expect(status).toMatchObject({ state: "error", nextStep: "Ask again in a few seconds; if this stays, check whether another plugin removes the psychoengine server." })
    // Without a runtime nothing is registered, so waiting does not help.
    const missing = await read(["SERVER_NOT_REGISTERED: Node is missing. Next step: Install Node.js 20 or newer."])
    expect(missing.state).toBe("not_configured")
  })
})
