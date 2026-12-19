#!/usr/bin/env node
// The MCP entry OpenCode runs. When the plugin passes `--pinned <peSha256> <distributionSha256> <playerSha256>`, it
// re-verifies `bin/pe`, `distribution.json` and `target/client/player_bg.wasm` at every spawn before running `pe mcp`.
//
//   bin/mcp.mjs [--pinned <peSha256> <distributionSha256> <playerSha256>] <pePath> mcp [options]
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"

function fail(code, message) {
  process.stderr.write(`${code}: ${message} Next step: Run /psychoengine-install, or restart OpenCode.\n`)
  process.exit(78)
}

const argv = process.argv.slice(2)
let pinnedPe
let pinnedDistribution
let pinnedPlayer
if (argv[0] === "--pinned") {
  pinnedPe = argv[1]
  pinnedDistribution = argv[2]
  pinnedPlayer = argv[3]
  if (!/^[a-f0-9]{64}$/.test(pinnedPe ?? "") || !/^[a-f0-9]{64}$/.test(pinnedDistribution ?? "") || !/^[a-f0-9]{64}$/.test(pinnedPlayer ?? "")) {
    fail("BINARY_UNVERIFIED", "the pinned SHA-256 values are malformed.")
  }
  argv.splice(0, 4)
}

const [binaryArg, ...args] = argv
if (!binaryArg) fail("BINARY_MISSING", "bin/mcp.mjs requires the pe binary path.")

const binary = resolve(binaryArg)
if (!existsSync(binary)) fail("BINARY_MISSING", `the pe binary at ${binary} does not exist.`)

function verifyFile(filePath, expectedSha256, label, options = {}) {
  if (!existsSync(filePath)) fail("BINARY_UNVERIFIED", `the pinned ${label} file is missing.`)
  let stat
  try {
    stat = lstatSync(filePath, { bigint: true })
  } catch (error) {
    fail("BINARY_UNVERIFIED", `the pinned ${label} file cannot be read (${error.message}).`)
  }
  if (!stat.isFile() || stat.isSymbolicLink()) fail("BINARY_UNVERIFIED", `the pinned ${label} file is not a regular file.`)
  if (options.executable && process.platform !== "win32") {
    const mode = Number(stat.mode & 0o7777n)
    if ((mode & 0o100) === 0 || (mode & 0o022) !== 0) fail("BINARY_UNVERIFIED", `the pinned ${label} file is not a safe executable (mode ${mode.toString(8)}).`)
  }
  const key = {
    dev: stat.dev.toString(),
    ino: stat.ino.toString(),
    size: stat.size.toString(),
    mtimeNs: stat.mtimeNs.toString(),
    ctimeNs: stat.ctimeNs.toString(),
  }
  const cacheFile = join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "psychoengine-plugin", "cache", "binary-integrity.json")
  const cached = (() => {
    try {
      const all = JSON.parse(readFileSync(cacheFile, "utf8"))
      const entry = all[filePath]
      return entry && entry.sha256 === expectedSha256 && Object.keys(key).every((k) => entry[k] === key[k]) ? entry : undefined
    } catch {
      return undefined
    }
  })()
  if (cached !== undefined) return
  const digest = createHash("sha256").update(readFileSync(filePath)).digest("hex")
  if (digest !== expectedSha256) fail("BINARY_UNVERIFIED", `the pinned ${label} file does not match its pinned SHA-256.`)
  try {
    mkdirSync(dirname(cacheFile), { recursive: true, mode: 0o700 })
    const all = (() => {
      try {
        return JSON.parse(readFileSync(cacheFile, "utf8"))
      } catch {
        return {}
      }
    })()
    all[filePath] = { ...key, sha256: digest }
    const temporary = `${cacheFile}.${process.pid}.tmp`
    writeFileSync(temporary, `${JSON.stringify(all, null, 2)}\n`, { mode: 0o600 })
    renameSync(temporary, cacheFile)
  } catch {
    // A cache write failure only causes a re-hash on the next spawn.
  }
}

if (pinnedPe !== undefined && pinnedDistribution !== undefined && pinnedPlayer !== undefined) {
  const root = dirname(dirname(binary))
  verifyFile(binary, pinnedPe, "pe", { executable: true })
  verifyFile(join(root, "distribution.json"), pinnedDistribution, "distribution.json")
  verifyFile(join(root, "target", "client", "player_bg.wasm"), pinnedPlayer, "player_bg.wasm")
}

const child = spawn(binary, args.length ? args : ["mcp"], {
  stdio: "inherit",
  env: { ...process.env },
})
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(signal, () => {
    if (child.exitCode === null) child.kill(signal)
  })
}
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
child.on("error", (error) => {
  fail("BINARY_MISSING", `the pe binary could not start (${error.message}).`)
})
