import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { join } from "node:path"

export const ORIGINAL_HOME = process.env.HOME ?? ""
export const ORIGINAL_XDG_DATA_HOME = process.env.XDG_DATA_HOME ?? ""
export const ORIGINAL_XDG_CACHE_HOME = process.env.XDG_CACHE_HOME ?? ""
export const ORIGINAL_PSYCHOENGINE_BIN = process.env.PSYCHOENGINE_BIN ?? ""
export const ORIGINAL_PSYCHOENGINE_HOME = process.env.PSYCHOENGINE_HOME ?? ""
export const ORIGINAL_ENGINE_HOME = process.env.ENGINE_HOME ?? ""
export const ORIGINAL_REQUIRE_LIVE_PROOF = process.env.PSYCHOENGINE_REQUIRE_LIVE_PROOF ?? ""

export const ROOT = realpathSync(mkdtempSync(join(realpathSync("/tmp"), "pe-host-")))
const init = spawnSync("git", ["init", "--quiet", ROOT], { encoding: "utf8" })
if (init.status !== 0) throw new Error(`git init ${ROOT} failed: ${init.stderr}`)
const home = join(ROOT, "home")
const KEEP = [
  "PATH",
  "LANG",
  "TZ",
  "TERM",
  "PSYCHOENGINE_NODE",
  "PSYCHOENGINE_PLAYWRIGHT",
  "CHROMIUM",
  "HEADLESS",
  "DEFAULT_GPU",
  "PSYCHOENGINE_BROWSER_OFFLINE",
  "PSYCHOENGINE_OFFLINE",
  "PSYCHOENGINE_BROWSER_AUTO_INSTALL",
]
for (const key of Object.keys(process.env)) if (!KEEP.includes(key) && !key.startsWith("BUN_")) delete process.env[key]
Object.assign(process.env, {
  HOME: home,
  OPENCODE_TEST_HOME: home,
  XDG_CONFIG_HOME: join(home, ".config"),
  XDG_DATA_HOME: join(home, ".local", "share"),
  XDG_CACHE_HOME: join(home, ".cache"),
  XDG_STATE_HOME: join(home, ".local", "state"),
  TMPDIR: join(ROOT, "tmp"),
})
for (const dir of [home, join(ROOT, "tmp")]) mkdirSync(dir, { recursive: true })
process.chdir(home)
process.on("exit", () => {
  try {
    rmSync(ROOT, { recursive: true, force: true })
  } catch {
    // Best-effort cleanup at process exit.
  }
})
