import { execFile } from "node:child_process"
import { existsSync, lstatSync, realpathSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { PINNED_VERSION, psychoError } from "../constants.js"
import {
  installPsychoEngine,
  installRootFor,
  platformKey,
  platformLabel,
  readPsychoPin,
  verifyTargetDirVerified,
  type TargetPin,
} from "./native.js"

export type BinarySource = "package" | "option" | "environment"

export interface BinaryInfo {
  readonly path: string
  readonly root: string | null
  readonly version: string | null
  readonly source: BinarySource
  readonly verified: boolean
  readonly platform: string
  readonly supported: boolean
  readonly tested: boolean
  readonly pinnedPeSha256?: string
  readonly pinnedDistributionSha256?: string
  readonly pinnedPlayerSha256?: string
}

export interface PsychoProbe {
  readonly version: string | null
  readonly tested: boolean
}

export interface DoctorFacts {
  readonly ready: boolean | null
  readonly version: string | null
  readonly mode: string | null
  readonly inventory: { readonly verified: boolean | null; readonly files: number | null }
  readonly player: { readonly ready: boolean | null }
  readonly skillReady: boolean | null
  readonly reason: string | null
}

interface ComponentFacts {
  readonly ready: boolean | null
  readonly version: string | null
}

interface WebGpuFacts {
  readonly available: boolean | null
  readonly adapter: string | null
  readonly reason: string | null
}

export interface BrowserFacts {
  readonly available: boolean
  readonly ready: boolean | null
  readonly host: string | null
  readonly components: {
    readonly node: ComponentFacts
    readonly playwright: ComponentFacts
    readonly chromium: ComponentFacts
  }
  readonly webgpu: WebGpuFacts
  readonly downloadBytes: number | null
  readonly reason: string | null
}

export interface BrowserStatus extends BrowserFacts {
  readonly cache: string | null
  readonly paths: { readonly node: string | null; readonly playwright: string | null; readonly chromium: string | null }
}

export function defaultCacheRoot(
  env: Readonly<Record<string, string | undefined>> = process.env,
  home: string = homedir(),
  platform: string = process.platform,
): string {
  const base = env.XDG_CACHE_HOME ?? (platform === "darwin" ? join(home, "Library", "Caches") : join(home, ".cache"))
  return join(base, "psychoengine-plugin")
}

function checkExecutable(filePath: string, platform: string = process.platform): string {
  const stat = lstatSync(filePath)
  if (!stat.isFile() || stat.isSymbolicLink()) {
    throw psychoError("BINARY_UNVERIFIED", `the binary at ${filePath} is not a regular file.`, "Run /psychoengine-install or fix file permissions.")
  }
  if (platform !== "win32") {
    const mode = stat.mode & 0o7777
    if ((mode & 0o100) === 0 || (mode & 0o022) !== 0) {
      throw psychoError("BINARY_UNVERIFIED", `the binary at ${filePath} is not a safe executable (mode ${mode.toString(8)}).`, "Run /psychoengine-install or fix file permissions.")
    }
  }
  return filePath
}

function pinMatch(pePath: string, target: TargetPin | undefined, version: string): { ok: true; root: string } | { ok: false; reason: string } {
  if (target === undefined) return { ok: false, reason: "no pinned target" }
  let root: string
  try {
    root = dirname(dirname(realpathSync(pePath)))
  } catch {
    return { ok: false, reason: "the binary path cannot be resolved" }
  }
  const checked = verifyTargetDirVerified(root, target, version)
  return checked.ok ? { ok: true, root } : { ok: false, reason: checked.reason }
}

function installationRootOf(pePath: string): string | null {
  try {
    const root = dirname(dirname(realpathSync(pePath)))
    return existsSync(join(root, "distribution.json")) ? root : null
  } catch {
    return null
  }
}

function existingUserInstall(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  version: string,
  target: TargetPin | undefined,
  platform: string = process.platform,
): { readonly root: string; readonly pePath: string } | undefined {
  if (target === undefined) return undefined
  const dataHome = env.XDG_DATA_HOME ?? join(home, ".local", "share")
  const prefixes = [env.PSYCHOENGINE_HOME, join(dataHome, "psychoengine"), join(home, ".local", "share", "psychoengine")].filter(
    (entry): entry is string => typeof entry === "string" && entry !== "",
  )
  const seen = new Set<string>()
  for (const prefix of prefixes) {
    const candidate = join(prefix, "versions", version)
    if (seen.has(candidate)) continue
    seen.add(candidate)
    if (!existsSync(candidate)) continue
    try {
      const checked = verifyTargetDirVerified(candidate, target, version)
      if (!checked.ok) continue
      checkExecutable(checked.pePath, platform)
      return { root: candidate, pePath: checked.pePath }
    } catch {
      // Ignore unverified installations and fall back to cache or download.
    }
  }
  return undefined
}

interface ResolveInput {
  readonly optionPath?: string
  readonly verify?: boolean
  readonly env?: Readonly<Record<string, string | undefined>>
  readonly platform?: string
  readonly arch?: string
  readonly packageRoot: string
  readonly cacheRoot: string
  readonly home?: string
  readonly mayDownload?: () => void | Promise<void>
  readonly signal?: AbortSignal
  readonly fetchImpl?: typeof fetch
}

export async function resolveBinary(input: ResolveInput): Promise<BinaryInfo> {
  const env = input.env ?? process.env
  const platform = input.platform ?? process.platform
  const arch = input.arch ?? process.arch
  const home = input.home ?? homedir()
  const verify = input.verify !== false
  const key = platformKey(platform, arch)
  const label = platformLabel(platform, arch)
  const pin = readPsychoPin(input.packageRoot)
  const target = key === undefined || pin === undefined ? undefined : pin.targets[key]
  const supported = key !== undefined && target !== undefined

  const pinnedHashes = (matched: boolean) =>
    matched && target !== undefined
      ? {
          pinnedPeSha256: target.executable.sha256,
          pinnedDistributionSha256: target.distribution.sha256,
          pinnedPlayerSha256: target.files["target/client/player_bg.wasm"]!.sha256,
        }
      : {}

  if (input.optionPath !== undefined) {
    const chosen = resolve(input.optionPath)
    if (!existsSync(chosen)) {
      throw psychoError("BINARY_MISSING", `the configured pe binary at ${chosen} does not exist.`, 'Fix the "path" option, or remove it to use the pinned release.')
    }
    checkExecutable(realpathSync(chosen), platform)
    const matched = verify && pin !== undefined && target !== undefined ? pinMatch(chosen, target, pin.version) : { ok: false as const, reason: "not checked" }
    return {
      path: chosen,
      root: matched.ok ? matched.root : installationRootOf(chosen),
      version: matched.ok ? pin!.version : null,
      source: "option",
      verified: matched.ok,
      platform: label,
      supported,
      tested: matched.ok,
      ...pinnedHashes(matched.ok),
    }
  }

  const fromEnv = env.PSYCHOENGINE_BIN
  if (fromEnv !== undefined && fromEnv !== "") {
    const chosen = resolve(fromEnv)
    if (!existsSync(chosen)) {
      throw psychoError("BINARY_MISSING", `PSYCHOENGINE_BIN points at ${chosen}, which does not exist.`, "Unset PSYCHOENGINE_BIN or point it at an existing pe executable.")
    }
    checkExecutable(realpathSync(chosen), platform)
    const matched = verify && pin !== undefined && target !== undefined ? pinMatch(chosen, target, pin.version) : { ok: false as const, reason: "not checked" }
    return {
      path: chosen,
      root: matched.ok ? matched.root : installationRootOf(chosen),
      version: matched.ok ? pin!.version : null,
      source: "environment",
      verified: matched.ok,
      platform: label,
      supported,
      tested: matched.ok,
      ...pinnedHashes(matched.ok),
    }
  }

  if (key === undefined || pin === undefined || target === undefined) {
    throw psychoError("UNSUPPORTED_PLATFORM", `there is no pinned PsychoEngine build for ${label}.`, 'Set the "path" option to a local pe executable.')
  }

  const cachedRoot = installRootFor(input.cacheRoot, pin.version, key, target.rootDir)
  if (existsSync(cachedRoot)) {
    const checked = verifyTargetDirVerified(cachedRoot, target, pin.version)
    if (checked.ok) {
      return {
        path: checkExecutable(checked.pePath, platform),
        root: cachedRoot,
        version: pin.version,
        source: "package",
        verified: true,
        platform: label,
        supported: true,
        tested: true,
        pinnedPeSha256: target.executable.sha256,
        pinnedDistributionSha256: target.distribution.sha256,
        pinnedPlayerSha256: target.files["target/client/player_bg.wasm"]!.sha256,
      }
    }
    if (verify) {
      throw psychoError("BINARY_UNVERIFIED", `the cached PsychoEngine installation is invalid (${checked.reason}).`, "Run /psychoengine-install to reinstall it cleanly.")
    }
    const fallbackPe = join(cachedRoot, target.executable.relPath)
    if (existsSync(fallbackPe)) {
      return {
        path: fallbackPe,
        root: cachedRoot,
        version: pin.version,
        source: "package",
        verified: false,
        platform: label,
        supported: true,
        tested: true,
      }
    }
  }

  const userInstalled = existingUserInstall(env, home, pin.version, target, platform)
  if (userInstalled !== undefined) {
    return {
      path: userInstalled.pePath,
      root: userInstalled.root,
      version: pin.version,
      source: "package",
      verified: true,
      platform: label,
      supported: true,
      tested: true,
      pinnedPeSha256: target.executable.sha256,
      pinnedDistributionSha256: target.distribution.sha256,
      pinnedPlayerSha256: target.files["target/client/player_bg.wasm"]!.sha256,
    }
  }

  if (input.mayDownload === undefined) {
    throw psychoError("BINARY_MISSING", `PsychoEngine ${pin.version} is not installed for ${label}.`, "Run /psychoengine-install, then restart OpenCode.")
  }
  await input.mayDownload()
  const installed = await installPsychoEngine({
    pin,
    key,
    cacheRoot: input.cacheRoot,
    ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
  })
  const root = installRootFor(input.cacheRoot, pin.version, key, target.rootDir)
  return {
    path: checkExecutable(installed.pePath, platform),
    root,
    version: pin.version,
    source: "package",
    verified: true,
    platform: label,
    supported: true,
    tested: true,
    pinnedPeSha256: target.executable.sha256,
    pinnedDistributionSha256: target.distribution.sha256,
    pinnedPlayerSha256: target.files["target/client/player_bg.wasm"]!.sha256,
  }
}

function runCli(
  bin: string,
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  timeoutMs = 5_000,
): Promise<{ ok: boolean; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(bin, [...args], { env: { ...process.env, ...env }, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) => {
      done({ ok: error === null, stdout: stdout.trim(), stderr: stderr.trim() })
    })
  })
}

export function parsePsychoVersion(output: string): string | null {
  try {
    const parsed = JSON.parse(output) as { version?: unknown; engine?: unknown }
    if (typeof parsed.version === "string" && /^\d+\.\d+\.\d+/.test(parsed.version)) return parsed.version
    if (typeof parsed.engine === "string" && /^\d+\.\d+\.\d+/.test(parsed.engine)) return parsed.engine
  } catch {
    // Fall through to text parsing.
  }
  const match = /\b(?:PsychoEngine|pe)\s+v?(\d+\.\d+\.\d+)\b/i.exec(output) ?? /\b(\d+\.\d+\.\d+)\b/.exec(output)
  return match?.[1] ?? null
}

export async function probeVersion(bin: string, env: Readonly<Record<string, string | undefined>> = {}, timeoutMs = 5_000): Promise<PsychoProbe> {
  const res = await runCli(bin, ["version"], env, timeoutMs)
  if (!res.ok) return { version: null, tested: false }
  const version = parsePsychoVersion(res.stdout)
  return { version, tested: version === PINNED_VERSION }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)
const booleanOrNull = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null)
const stringOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null)
const numberOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null)

export function emptyDoctor(reason: string | null = null): DoctorFacts {
  return {
    ready: null,
    version: null,
    mode: null,
    inventory: { verified: null, files: null },
    player: { ready: null },
    skillReady: null,
    reason,
  }
}

export function parseDoctorOutput(output: string): DoctorFacts | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(output)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  const inventory = isRecord(parsed.inventory) ? parsed.inventory : undefined
  const player = isRecord(parsed.player) ? parsed.player : undefined
  return {
    ready: booleanOrNull(parsed.ready),
    version: stringOrNull(parsed.version),
    mode: stringOrNull(parsed.mode),
    inventory: { verified: booleanOrNull(inventory?.verified), files: numberOrNull(inventory?.files) },
    player: { ready: booleanOrNull(player?.ready) },
    skillReady: booleanOrNull(parsed.skillReady),
    reason: null,
  }
}

export async function readDoctor(bin: string, env: Readonly<Record<string, string | undefined>> = {}, timeoutMs = 15_000): Promise<DoctorFacts> {
  const res = await runCli(bin, ["doctor"], env, timeoutMs)
  if (!res.ok) return emptyDoctor(res.stderr || "pe doctor failed")
  const facts = parseDoctorOutput(res.stdout)
  return facts ?? emptyDoctor("could not parse pe doctor output")
}

export function emptyBrowser(reason: string | null = null): BrowserStatus {
  return {
    available: false,
    ready: null,
    host: null,
    components: { node: { ready: null, version: null }, playwright: { ready: null, version: null }, chromium: { ready: null, version: null } },
    webgpu: { available: null, adapter: null, reason: null },
    downloadBytes: null,
    reason,
    cache: null,
    paths: { node: null, playwright: null, chromium: null },
  }
}

export function parseBrowserOutput(output: string): BrowserStatus | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(output)
  } catch {
    return null
  }
  if (!isRecord(parsed)) return null
  const components = isRecord(parsed.components) ? parsed.components : {}
  const component = (name: string): { facts: ComponentFacts; path: string | null } => {
    const entry = isRecord(components[name]) ? components[name] : undefined
    return {
      facts: { ready: booleanOrNull(entry?.ready), version: stringOrNull(entry?.version) ?? null },
      path: stringOrNull(entry?.path),
    }
  }
  const node = component("node")
  const playwright = component("playwright")
  const chromium = component("chromium")
  return {
    available: true,
    ready: booleanOrNull(parsed.ready),
    host: stringOrNull(parsed.host),
    components: { node: node.facts, playwright: playwright.facts, chromium: chromium.facts },
    webgpu: { available: null, adapter: null, reason: null },
    downloadBytes: numberOrNull(parsed.downloadBytes),
    reason: null,
    cache: stringOrNull(parsed.cache),
    paths: { node: node.path, playwright: playwright.path, chromium: chromium.path },
  }
}

export async function readBrowserStatus(
  bin: string,
  env: Readonly<Record<string, string | undefined>> = {},
  timeoutMs = 10_000,
): Promise<BrowserStatus> {
  const res = await runCli(bin, ["browser", "status"], env, timeoutMs)
  if (!res.ok) return emptyBrowser(res.stderr || "pe browser status failed")
  const facts = parseBrowserOutput(res.stdout)
  return facts ?? emptyBrowser("could not parse pe browser status output")
}

const WEBGPU_PROBE = `
import http from "node:http";
import { pathToFileURL } from "node:url";
const server = http.createServer((request, response) => {
  response.writeHead(200, { "content-type": "text/html" });
  response.end("<!doctype html><html><body>probe</body></html>");
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
let browser;
try {
  const { chromium } = await import(pathToFileURL(process.env.PE_PROBE_PLAYWRIGHT).href);
  browser = await chromium.launch({
    executablePath: process.env.PE_PROBE_CHROMIUM,
    headless: true,
    args: ["--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--use-angle=metal"],
  });
  const page = await browser.newPage();
  await page.goto("http://127.0.0.1:" + port + "/");
  const result = await page.evaluate(async () => {
    if (!navigator.gpu) return { available: false, reason: "navigator.gpu is missing" };
    const adapter = await navigator.gpu.requestAdapter();
    if (!adapter) return { available: false, reason: "no WebGPU adapter" };
    const info = adapter.info || {};
    const parts = [info.vendor, info.architecture, info.device, info.description].filter((value) => typeof value === "string" && value !== "");
    return { available: true, adapter: parts.length ? parts.join(" ") : null, reason: null };
  });
  process.stdout.write("PE_WEBGPU " + JSON.stringify(result) + "\\n");
} catch (error) {
  process.stdout.write("PE_WEBGPU " + JSON.stringify({ available: false, adapter: null, reason: String(error && error.message ? error.message : error) }) + "\\n");
} finally {
  if (browser) await browser.close().catch(() => undefined);
  server.close();
}
`

function runWebGpuProbe(nodePath: string, playwrightPath: string, chromiumPath: string, timeoutMs: number): Promise<WebGpuFacts> {
  return new Promise((done) => {
    execFile(
      nodePath,
      ["--input-type=module", "--eval", WEBGPU_PROBE],
      { env: { ...process.env, PE_PROBE_PLAYWRIGHT: playwrightPath, PE_PROBE_CHROMIUM: chromiumPath }, timeout: timeoutMs, maxBuffer: 256 * 1024 },
      (error, stdout, stderr) => {
        const line = stdout
          .split(/\r?\n/)
          .reverse()
          .find((entry) => entry.startsWith("PE_WEBGPU "))
        if (line !== undefined) {
          try {
            const parsed = JSON.parse(line.slice("PE_WEBGPU ".length)) as { available?: unknown; adapter?: unknown; reason?: unknown }
            return done({ available: parsed.available === true, adapter: stringOrNull(parsed.adapter), reason: stringOrNull(parsed.reason) })
          } catch {
            // Fall through to the failure result.
          }
        }
        const reason = error?.message ?? (stderr.trim() || "WebGPU probe failed")
        done({ available: false, adapter: null, reason })
      },
    )
  })
}

export async function probeWebGpu(status: BrowserStatus, timeoutMs = 15_000): Promise<BrowserStatus> {
  const { node, playwright, chromium } = status.paths
  if (!status.available || status.ready !== true || node === null || playwright === null || chromium === null) {
    return { ...status, webgpu: { available: false, adapter: null, reason: "browser components are not ready" } }
  }
  if (!existsSync(node) || !existsSync(playwright) || !existsSync(chromium)) {
    return { ...status, webgpu: { available: false, adapter: null, reason: "browser component paths do not exist" } }
  }
  const webgpu = await runWebGpuProbe(node, playwright, chromium, timeoutMs)
  return { ...status, webgpu }
}

export function browserFacts(status: BrowserStatus): BrowserFacts {
  const { available, ready, host, components, webgpu, downloadBytes, reason } = status
  return { available, ready, host, components, webgpu, downloadBytes, reason }
}

export async function installBrowser(
  bin: string,
  env: Readonly<Record<string, string | undefined>>,
  timeoutMs = 600_000,
): Promise<{ ok: boolean; status: BrowserStatus | null; output: string }> {
  const res = await runCli(bin, ["browser", "install"], env, timeoutMs)
  if (!res.ok) return { ok: false, status: null, output: res.stderr || res.stdout || "pe browser install failed" }
  const parsed = parseBrowserOutput(res.stdout)
  return { ok: parsed !== null, status: parsed, output: parsed === null ? res.stdout.slice(0, 300) : "" }
}
