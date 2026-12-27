import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { devNull } from "node:os"
import { resolveScriptRuntime } from "../../src/provider/runtime.js"
import { engineEnvironment, registerServer, resolveServerEntry, serverCommand, type ServerSource } from "../../src/provider/server.js"
import type { BinaryInfo } from "../../src/provider/binary.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const sha256 = (data: string) => createHash("sha256").update(data).digest("hex")

const pinned: BinaryInfo = {
  path: "/cache/native/0.2.2/darwin-arm64/psychoengine/bin/pe",
  root: "/cache/native/0.2.2/darwin-arm64/psychoengine",
  version: "0.2.2",
  source: "package",
  verified: true,
  platform: "darwin-arm64",
  supported: true,
  tested: true,
  pinnedPeSha256: "a".repeat(64),
  pinnedDistributionSha256: "b".repeat(64),
  pinnedPlayerSha256: "c".repeat(64),
}

const unpinned: BinaryInfo = { ...pinned, pinnedPeSha256: undefined, pinnedDistributionSha256: undefined, pinnedPlayerSha256: undefined }

describe("MCP server command and environment", () => {
  test("builds the verifying wrapper command with pinned hashes and a session", () => {
    const cmd = serverCommand(pinned, { session: "s_abc", noOutputSchema: false, projectRoot: "/work/game" }, "all")
    expect(cmd[0]).toMatch(/bin\/mcp\.mjs$/)
    expect(cmd.slice(1, 7)).toEqual(["--pinned", "a".repeat(64), "b".repeat(64), "c".repeat(64), pinned.path, "mcp"])
    expect(cmd).toContain("--session")
    expect(cmd[cmd.indexOf("--session") + 1]).toBe("s_abc")
    expect(cmd).toContain("--root")
    expect(cmd[cmd.indexOf("--root") + 1]).toBe("/work/game")
    expect(cmd).not.toContain("--tools")
    expect(cmd).not.toContain("--grants")
    expect(cmd).not.toContain("--no-output-schema")
  })

  test("ask-changes leaves tools and grants unset, read-only adds curated tools and --grants read", () => {
    const ask = serverCommand(pinned, {}, "ask-changes")
    expect(ask).not.toContain("--tools")
    expect(ask).not.toContain("--grants")
    const readOnly = serverCommand(pinned, {}, "read-only")
    expect(readOnly).toContain("--tools")
    expect(readOnly[readOnly.indexOf("--tools") + 1]).toBe("scene,project,schema")
    expect(readOnly).toContain("--grants")
    expect(readOnly[readOnly.indexOf("--grants") + 1]).toBe("read")
    const custom = serverCommand(pinned, { tools: "view,artifact", noOutputSchema: true }, "read-only")
    expect(custom[custom.indexOf("--tools") + 1]).toBe("view,artifact")
    expect(custom).toContain("--no-output-schema")
    const allWithTools = serverCommand(pinned, { tools: "scene" }, "all")
    expect(allWithTools[allWithTools.indexOf("--tools") + 1]).toBe("scene")
    expect(allWithTools).not.toContain("--grants")
    const direct = serverCommand(pinned, { tools: "*", noOutputSchema: true }, "ask-changes")
    expect(direct).toContain("--direct")
    expect(direct).toContain("--no-output-schema")
    expect(direct).not.toContain("--tools")
    const readOnlyDirect = serverCommand(pinned, { tools: "*" }, "read-only")
    expect(readOnlyDirect).toContain("--direct")
    expect(readOnlyDirect).toContain("--grants")
    expect(readOnlyDirect[readOnlyDirect.indexOf("--grants") + 1]).toBe("read")
  })

  test("unpinned binaries omit --pinned", () => {
    const cmd = serverCommand(unpinned, {}, "all")
    expect(cmd).not.toContain("--pinned")
    expect(cmd.slice(1)).toEqual([unpinned.path, "mcp"])
  })

  test("builds a clean environment with ENGINE_HOME, ENGINE_STATE and PSYCHOENGINE_BROWSER_CACHE", () => {
    expect(engineEnvironment({}, "/root")).toEqual({ ENGINE_HOME: "/root" })
    expect(engineEnvironment({ stateDir: "/state", browserCacheDir: "/browser" }, "/root")).toEqual({
      ENGINE_HOME: "/root",
      ENGINE_STATE: "/state",
      PSYCHOENGINE_BROWSER_CACHE: "/browser",
    })
    expect(engineEnvironment({ stateDir: "/state", browserCacheDir: "/browser" }, null)).toEqual({
      ENGINE_STATE: "/state",
      PSYCHOENGINE_BROWSER_CACHE: "/browser",
    })
    expect(engineEnvironment({})).toEqual({})
  })

  test("registers when absent, adopts existing pe mcp, and flags non-pe conflicts", async () => {
    const store = new Map<string, { type: "local" | "remote"; command?: string[]; environment?: Record<string, string> }>()
    const editor = {
      get: (k: string) => store.get(k) as never,
      set: (k: string, v: unknown) => {
        store.set(k, v as never)
      },
      update: (k: string, fn: (c: Record<string, unknown>) => void) => {
        const cur = store.get(k) as Record<string, unknown>
        if (cur) fn(cur)
      },
    }
    const mcp = {
      transform: (cb: (e: typeof editor) => void) => {
        cb(editor)
        return Promise.resolve({ dispose: async () => undefined })
      },
    }
    let recorded: ServerSource | undefined
    await registerServer(mcp as never, { command: ["/pkg/bin/mcp.mjs", "/bin/pe", "mcp"], environment: { ENGINE_HOME: "/home" } }, (s) => {
      recorded = s
    })
    expect(recorded?.type).toBe("plugin")
    expect(store.get("psychoengine")).toEqual({ type: "local", command: ["/pkg/bin/mcp.mjs", "/bin/pe", "mcp"], environment: { ENGINE_HOME: "/home" } })

    store.set("psychoengine", { type: "local", command: ["/usr/local/bin/pe", "mcp", "--session", "x"], environment: { FOO: "1" } })
    await registerServer(mcp as never, { command: ["/pkg/bin/mcp.mjs", "/bin/pe", "mcp"], environment: { ENGINE_STATE: "/state" } }, (s) => {
      recorded = s
    })
    expect(recorded?.type).toBe("adopted")
    expect(store.get("psychoengine")?.environment).toEqual({ FOO: "1", ENGINE_STATE: "/state" })
    expect(store.get("psychoengine")?.command).toEqual(["/pkg/bin/mcp.mjs", "/bin/pe", "mcp"])

    store.set("psychoengine", { type: "local", command: ["node", "other-server.js"] })
    await registerServer(mcp as never, { command: ["/pkg/bin/mcp.mjs", "/bin/pe", "mcp"], environment: {} }, (s) => {
      recorded = s
    })
    expect(recorded?.type).toBe("conflict")

    store.set("psychoengine", { type: "remote" })
    await registerServer(mcp as never, { command: ["/pkg/bin/mcp.mjs", "/bin/pe", "mcp"], environment: {} }, (s) => {
      recorded = s
    })
    expect(recorded?.type).toBe("conflict")
  })

  test("selects PATH node when usable, falls back to execPath, and refuses when neither works", () => {
    const bunFlags = [`--config=${devNull}`, "--no-env-file", "--no-install"]
    const noPathNode = () => ({ status: null, stdout: "" })

    expect(
      resolveScriptRuntime("/pkg/bin/mcp.mjs", ["/bin/pe", "mcp"], {
        probe: (cmd) => (cmd === "node" ? { status: 0, stdout: "22.12.0\n" } : { status: 1, stdout: "" }),
      }),
    ).toEqual({ command: ["/pkg/bin/mcp.mjs", "/bin/pe", "mcp"], environment: {} })

    expect(
      resolveScriptRuntime("/pkg/bin/mcp.mjs", ["/bin/pe", "mcp"], {
        execPath: "/opt/node/bin/node",
        probe: noPathNode,
      }),
    ).toEqual({ command: ["/opt/node/bin/node", "/pkg/bin/mcp.mjs", "/bin/pe", "mcp"], environment: {} })

    expect(
      resolveScriptRuntime("/pkg/bin/mcp.mjs", ["/bin/pe", "mcp"], {
        execPath: "/opt/bun/bin/bun",
        probe: noPathNode,
      }),
    ).toEqual({ command: ["/opt/bun/bin/bun", ...bunFlags, "/pkg/bin/mcp.mjs", "/bin/pe", "mcp"], environment: {} })

    expect(
      resolveScriptRuntime("/pkg/bin/mcp.mjs", ["/bin/pe", "mcp"], {
        execPath: "/usr/local/bin/opencode",
        probe: noPathNode,
      }),
    ).toEqual({
      command: ["/usr/local/bin/opencode", ...bunFlags, "/pkg/bin/mcp.mjs", "/bin/pe", "mcp"],
      environment: { BUN_BE_BUN: "1" },
    })

    // After an update in place the new program at the same path is used.
    expect(
      resolveScriptRuntime("/pkg/bin/mcp.mjs", [], { execPath: "/usr/local/bin/opencode (deleted)", probe: noPathNode })?.command[0],
    ).toBe("/usr/local/bin/opencode")

    expect(
      resolveScriptRuntime("/pkg/bin/mcp.mjs", ["/bin/pe", "mcp"], {
        execPath: "/usr/bin/false",
        probe: noPathNode,
      }),
    ).toBeUndefined()

    const entry = resolveServerEntry(
      { path: "/bin/pe", root: "/cache/root", version: "0.2.2", source: "package", verified: true, platform: "linux-x64", supported: true, tested: true },
      { verifyBinary: true, allowUntestedHost: false, access: "all", noOutputSchema: false },
      "all",
      "/cache/root",
      { execPath: "/usr/local/bin/opencode", probe: noPathNode },
    )
    expect(entry?.environment).toEqual({ ENGINE_HOME: "/cache/root", BUN_BE_BUN: "1" })
    expect(entry?.command.slice(0, 4)).toEqual(["/usr/local/bin/opencode", ...bunFlags])
  })

  test.skipIf(process.platform === "win32")("a node that hangs does not hold OpenCode, and a project's node is not probed", () => {
    const dir = mkdtempSync(join(tmpdir(), "pe-shim-"))
    const cwd = process.cwd()
    try {
      writeFileSync(join(dir, "node"), `#!/bin/sh\ntouch "${join(dir, "ran")}"\ntrap "" TERM\nfor i in 1 2 3 4 5 6 7 8; do sleep 1; done\n`)
      chmodSync(join(dir, "node"), 0o755)
      const started = Date.now()
      expect(resolveScriptRuntime("/s.mjs", [], { env: { PATH: `${dir}:/usr/bin:/bin` }, execPath: "/x/opencode" })?.command[0]).toBe("/x/opencode")
      expect(Date.now() - started).toBeLessThan(4_000)
      rmSync(join(dir, "ran"))
      process.chdir(dir)
      resolveScriptRuntime("/s.mjs", [], { env: { PATH: ".:/nonexistent" }, execPath: "/x/opencode" })
      expect(existsSync(join(dir, "ran"))).toBe(false)
    } finally {
      process.chdir(cwd)
      rmSync(dir, { recursive: true, force: true })
    }
  }, 10_000)
})

describe("bin/mcp.mjs spawn verification", () => {
  function install(): { root: string; pe: string; peSha: string; distributionSha: string; playerSha: string; cleanup: () => void } {
    const dir = mkdtempSync(join(tmpdir(), "pe-wrapper-"))
    mkdirSync(join(dir, "bin"), { recursive: true })
    mkdirSync(join(dir, "target", "client"), { recursive: true })
    const peContent = "#!/bin/sh\necho wrapper-ok \"$@\"\n"
    const distribution = `${JSON.stringify({ schema: "psychoengine.distribution.v1", version: "0.2.2", target: "macos-arm64" })}\n`
    const player = "fake wasm"
    const pe = join(dir, "bin", "pe")
    writeFileSync(pe, peContent)
    chmodSync(pe, 0o755)
    writeFileSync(join(dir, "distribution.json"), distribution)
    writeFileSync(join(dir, "target", "client", "player_bg.wasm"), player)
    return {
      root: dir,
      pe,
      peSha: sha256(peContent),
      distributionSha: sha256(distribution),
      playerSha: sha256(player),
      cleanup: () => rmSync(dir, { recursive: true, force: true }),
    }
  }

  function run(args: string[], env: Record<string, string> = {}): { status: number; stdout: string; stderr: string } {
    try {
      const stdout = execFileSync(process.execPath, [join(repo, "bin", "mcp.mjs"), ...args], {
        encoding: "utf8",
        env: { ...process.env, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      })
      return { status: 0, stdout, stderr: "" }
    } catch (error) {
      const failure = error as { status?: number; stdout?: string; stderr?: string }
      return { status: failure.status ?? 1, stdout: failure.stdout ?? "", stderr: failure.stderr ?? "" }
    }
  }

  test("runs the binary when pe, distribution.json and player_bg.wasm all match the pinned hashes", () => {
    const fixture = install()
    try {
      const ok = run(["--pinned", fixture.peSha, fixture.distributionSha, fixture.playerSha, fixture.pe, "mcp"])
      expect(ok.status).toBe(0)
      expect(ok.stdout).toContain("wrapper-ok mcp")
      const again = run(["--pinned", fixture.peSha, fixture.distributionSha, fixture.playerSha, fixture.pe, "mcp"])
      expect(again.status).toBe(0)
    } finally {
      fixture.cleanup()
    }
  })

  test("refuses a tampered binary, distribution.json or player_bg.wasm on spawn", () => {
    const fixture = install()
    try {
      writeFileSync(join(fixture.root, "distribution.json"), '{"tampered":true}\n')
      const badDistribution = run(["--pinned", fixture.peSha, fixture.distributionSha, fixture.playerSha, fixture.pe, "mcp"])
      expect(badDistribution.status).toBe(78)
      expect(badDistribution.stderr).toContain("BINARY_UNVERIFIED")
      expect(badDistribution.stderr).toContain("Next step: ")

      writeFileSync(join(fixture.root, "distribution.json"), '{"schema":"psychoengine.distribution.v1","version":"0.2.2","target":"macos-arm64"}\n')
      writeFileSync(join(fixture.root, "target", "client", "player_bg.wasm"), "tampered wasm")
      const badPlayer = run(["--pinned", fixture.peSha, fixture.distributionSha, fixture.playerSha, fixture.pe, "mcp"])
      expect(badPlayer.status).toBe(78)
      expect(badPlayer.stderr).toContain("player_bg.wasm")

      writeFileSync(join(fixture.root, "target", "client", "player_bg.wasm"), "fake wasm")
      writeFileSync(fixture.pe, "#!/bin/sh\necho tampered\n")
      chmodSync(fixture.pe, 0o755)
      const badPe = run(["--pinned", fixture.peSha, fixture.distributionSha, fixture.playerSha, fixture.pe, "mcp"])
      expect(badPe.status).toBe(78)
      expect(badPe.stderr).toContain("BINARY_UNVERIFIED")
    } finally {
      fixture.cleanup()
    }
  })

  test("re-hashes after a warm integrity cache entry when a pinned file changes", () => {
    const fixture = install()
    const dataHome = mkdtempSync(join(tmpdir(), "pe-wrapper-data-"))
    try {
      const env = { XDG_DATA_HOME: dataHome }
      const args = ["--pinned", fixture.peSha, fixture.distributionSha, fixture.playerSha, fixture.pe, "mcp"]
      const warm = run(args, env)
      expect(warm.status).toBe(0)
      const cacheFile = join(dataHome, "psychoengine-plugin", "cache", "binary-integrity.json")
      expect(existsSync(cacheFile)).toBe(true)
      writeFileSync(join(fixture.root, "target", "client", "player_bg.wasm"), "tampered after warm cache")
      const rejected = run(args, env)
      expect(rejected.status).toBe(78)
      expect(rejected.stderr).toContain("BINARY_UNVERIFIED")
      expect(rejected.stderr).toContain("player_bg.wasm")
    } finally {
      rmSync(dataHome, { recursive: true, force: true })
      fixture.cleanup()
    }
  })

  test("refuses malformed pinned hashes and a missing binary", () => {
    const fixture = install()
    try {
      const malformed = run(["--pinned", "abc", fixture.distributionSha, fixture.playerSha, fixture.pe, "mcp"])
      expect(malformed.status).toBe(78)
      expect(malformed.stderr).toContain("malformed")
      const missing = run(["missing-pe", "mcp"])
      expect(missing.status).toBe(78)
      expect(missing.stderr).toContain("BINARY_MISSING")
    } finally {
      fixture.cleanup()
    }
  })
})
