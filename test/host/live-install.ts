import {
  ORIGINAL_ENGINE_HOME,
  ORIGINAL_HOME,
  ORIGINAL_PSYCHOENGINE_BIN,
  ORIGINAL_PSYCHOENGINE_HOME,
  ORIGINAL_REQUIRE_LIVE_PROOF,
  ORIGINAL_XDG_CACHE_HOME,
  ORIGINAL_XDG_DATA_HOME,
} from "./isolate.js"
import { existsSync, readFileSync, realpathSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { platformKey, readPsychoPin, verifyTargetDirVerified, type TargetPin } from "../../src/provider/native.js"

const repo = fileURLToPath(new URL("../../", import.meta.url))
export const liveManifest = JSON.parse(readFileSync(join(repo, "manifest", "psychoengine.json"), "utf8")) as {
  version: string
  operations: { name: string; class: string; effect: string; grant: string }[]
}
const pin = readPsychoPin(repo)
const targetKey = platformKey()
const target = pin !== undefined && targetKey !== undefined ? pin.targets[targetKey] : undefined

export interface LiveInstall {
  readonly pe: string
  readonly home: string
  readonly target: TargetPin
}

function candidateRoots(): { readonly source: string; readonly root: string }[] {
  const candidates: { readonly source: string; readonly root: string }[] = []
  const add = (source: string, root: string | undefined) => {
    if (root === undefined || root === "") return
    candidates.push({ source, root: resolve(root) })
  }
  const dataHome = ORIGINAL_XDG_DATA_HOME !== "" ? ORIGINAL_XDG_DATA_HOME : ORIGINAL_HOME !== "" ? join(ORIGINAL_HOME, ".local", "share") : ""
  const cacheBase =
    ORIGINAL_XDG_CACHE_HOME !== ""
      ? ORIGINAL_XDG_CACHE_HOME
      : ORIGINAL_HOME !== ""
        ? process.platform === "darwin"
          ? join(ORIGINAL_HOME, "Library", "Caches")
          : join(ORIGINAL_HOME, ".cache")
        : ""
  if (ORIGINAL_PSYCHOENGINE_BIN !== "") {
    const binary = resolve(ORIGINAL_PSYCHOENGINE_BIN)
    let resolved = binary
    try {
      resolved = realpathSync(binary)
    } catch {
      // Keep the unresolved candidate so the missing binary appears in the verification reasons.
    }
    add("PSYCHOENGINE_BIN", dirname(dirname(resolved)))
  }
  add("ENGINE_HOME", ORIGINAL_ENGINE_HOME)
  if (pin !== undefined) {
    if (ORIGINAL_PSYCHOENGINE_HOME !== "") {
      add("PSYCHOENGINE_HOME versions", join(ORIGINAL_PSYCHOENGINE_HOME, "versions", pin.version))
      add("PSYCHOENGINE_HOME root", ORIGINAL_PSYCHOENGINE_HOME)
    }
    if (dataHome !== "") add("XDG_DATA_HOME", join(dataHome, "psychoengine", "versions", pin.version))
    if (ORIGINAL_HOME !== "") add("HOME versions", join(ORIGINAL_HOME, ".local", "share", "psychoengine", "versions", pin.version))
    if (cacheBase !== "" && targetKey !== undefined && target !== undefined) {
      add("pinned cache", join(cacheBase, "psychoengine-plugin", "native", pin.version, targetKey, target.rootDir))
    }
  }
  return candidates
}

function findVerifiedLiveInstall(): { readonly install?: LiveInstall; readonly reasons: readonly string[] } {
  if (pin === undefined) return { reasons: ["manifest/psychoengine.json is missing or invalid"] }
  if (targetKey === undefined || target === undefined) return { reasons: [`manifest/psychoengine.json has no pinned target for ${process.platform}-${process.arch}`] }
  const reasons: string[] = []
  const seen = new Set<string>()
  for (const candidate of candidateRoots()) {
    let root: string
    try {
      root = realpathSync(candidate.root)
    } catch {
      reasons.push(`${candidate.source} is missing at ${candidate.root}`)
      continue
    }
    if (seen.has(root)) continue
    seen.add(root)
    if (!existsSync(join(root, "distribution.json"))) {
      reasons.push(`${candidate.source} has no distribution.json at ${root}`)
      continue
    }
    const checked = verifyTargetDirVerified(root, target, pin.version)
    if (!checked.ok) {
      reasons.push(`${candidate.source} failed pinned verification: ${checked.reason}`)
      continue
    }
    return { install: { pe: checked.pePath, home: root, target }, reasons }
  }
  return { reasons }
}

export const discoveredLive = findVerifiedLiveInstall()
export const liveInstall = discoveredLive.install
export const liveReady = liveInstall !== undefined

export function liveInstallOrThrow(): LiveInstall {
  if (liveInstall === undefined) throw new Error("no verified pinned pe 0.2.2 installation is available")
  return liveInstall
}

if (ORIGINAL_REQUIRE_LIVE_PROOF === "1" && liveInstall === undefined) {
  const detail = discoveredLive.reasons.length > 0 ? discoveredLive.reasons.join("; ") : "no candidate installation found"
  throw new Error(`PSYCHOENGINE_REQUIRE_LIVE_PROOF=1 requires a verified pinned pe ${liveManifest.version} installation with matching distribution.json; offline fake-pe tests are not live proof (${detail})`)
}

export interface LocalBrowserFixture {
  readonly node: string
  readonly playwright: string
  readonly chromium: string
}

export function localBrowserFixture(): LocalBrowserFixture | undefined {
  const enabled = (value: string | undefined) => /^(1|true|yes|on)$/i.test(value ?? "")
  const offline = enabled(process.env.PSYCHOENGINE_BROWSER_OFFLINE) || enabled(process.env.PSYCHOENGINE_OFFLINE)
  if (!offline || !enabled(process.env.HEADLESS) || process.env.PSYCHOENGINE_BROWSER_AUTO_INSTALL !== "0") return undefined
  const node = process.env.PSYCHOENGINE_NODE ?? ""
  const playwright = process.env.PSYCHOENGINE_PLAYWRIGHT ?? ""
  const chromium = process.env.CHROMIUM ?? ""
  if (node === "" || playwright === "" || chromium === "" || !existsSync(node) || !existsSync(playwright) || !existsSync(chromium)) return undefined
  return { node, playwright, chromium }
}
