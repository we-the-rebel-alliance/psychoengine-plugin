import { execFileSync, spawnSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { createWriteStream, existsSync, lstatSync, readFileSync } from "node:fs"
import { chmod, mkdir, rename, rm } from "node:fs/promises"
import { dirname, join } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { psychoError } from "../constants.js"
import { VERSION } from "../version.js"

type PlatformKey = "darwin-arm64" | "darwin-x64" | "linux-x64-gnu" | "win32-x64"

interface FilePin {
  readonly relPath: string
  readonly bytes: number
  readonly sha256: string
}

export interface TargetPin {
  readonly target: string
  readonly archive: string
  readonly format: "tar.gz" | "zip"
  readonly url: string
  readonly archiveBytes: number
  readonly archiveSha256: string
  readonly rootDir: string
  readonly executable: FilePin
  readonly distribution: FilePin
  readonly files: Readonly<Record<string, FilePin>>
}

interface OperationPin {
  readonly name: string
  readonly class: string
  readonly effect: string
  readonly grant: string
}

interface PsychoPin {
  readonly schema: 1
  readonly app: "psychoengine"
  readonly version: string
  readonly release: string
  readonly repo: string
  readonly upstream: string
  readonly licence: string
  readonly signingKeySha256: string
  readonly registrySchema: string
  readonly pinnedAt: string
  readonly operations: readonly OperationPin[]
  readonly targets: Readonly<Partial<Record<PlatformKey, TargetPin>>>
}

const HEX64 = /^[a-f0-9]{64}$/
const ALLOWED_HOSTS = new Set(["github.com"])
const DEFAULT_STALL_MS = 120_000
const FILES = [
  "distribution.json",
  "target/client/player_bg.wasm",
  "target/client/player.js",
  "web/runtime.mjs",
  "skills/psychoengine/SKILL.md",
  "docs/api.json",
  "licenses/manifest.json",
  "scripts/install.sh",
  "scripts/install.ps1",
] as const

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

export function platformKey(platform: string = process.platform, arch: string = process.arch): PlatformKey | undefined {
  if (platform === "darwin" && arch === "arm64") return "darwin-arm64"
  if (platform === "darwin" && arch === "x64") return "darwin-x64"
  if (platform === "linux" && arch === "x64") return "linux-x64-gnu"
  if (platform === "win32" && arch === "x64") return "win32-x64"
  return undefined
}

export const platformLabel = (platform: string = process.platform, arch: string = process.arch) => `${platform}-${arch}`

function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex")
}

function validUrl(value: unknown, field: string): string {
  if (typeof value !== "string") throw psychoError("INSTALL_FAILED", `the pin ${field} is not a URL.`, "Reinstall psychoengine-plugin.")
  let parsed: URL
  try {
    parsed = new URL(value)
  } catch {
    throw psychoError("INSTALL_FAILED", `the pin ${field} is malformed.`, "Reinstall psychoengine-plugin.")
  }
  if (parsed.protocol !== "https:" || !ALLOWED_HOSTS.has(parsed.hostname)) {
    throw psychoError("INSTALL_FAILED", `the pin ${field} points outside github.com.`, "Reinstall psychoengine-plugin.")
  }
  return value
}

function safeRelative(value: unknown, label: string): string {
  if (typeof value !== "string" || value === "" || value.startsWith("/") || value.includes("\\")) {
    throw psychoError("INSTALL_FAILED", `the pin ${label} is not a relative POSIX path.`, "Reinstall psychoengine-plugin.")
  }
  if (value.split("/").some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw psychoError("INSTALL_FAILED", `the pin ${label} has an unsafe path segment.`, "Reinstall psychoengine-plugin.")
  }
  return value
}

function parseFilePin(raw: unknown, label: string, expectedPath?: string): FilePin {
  if (!isRecord(raw)) throw psychoError("INSTALL_FAILED", `the pin ${label} entry is invalid.`, "Reinstall psychoengine-plugin.")
  const relPath = safeRelative(raw.relPath, `${label}.relPath`)
  if (expectedPath !== undefined && relPath !== expectedPath) {
    throw psychoError("INSTALL_FAILED", `the pin ${label} names ${relPath}, not ${expectedPath}.`, "Reinstall psychoengine-plugin.")
  }
  const { bytes, sha256 } = raw
  if (typeof bytes !== "number" || !Number.isInteger(bytes) || bytes <= 0) {
    throw psychoError("INSTALL_FAILED", `the pin ${label}.bytes is invalid.`, "Reinstall psychoengine-plugin.")
  }
  if (typeof sha256 !== "string" || !HEX64.test(sha256)) {
    throw psychoError("INSTALL_FAILED", `the pin ${label}.sha256 is invalid.`, "Reinstall psychoengine-plugin.")
  }
  return { relPath, bytes, sha256 }
}

export function parsePsychoPin(raw: unknown): PsychoPin {
  if (!isRecord(raw) || raw.schema !== 1 || raw.app !== "psychoengine" || typeof raw.version !== "string" || !isRecord(raw.targets)) {
    throw psychoError("INSTALL_FAILED", "manifest/psychoengine.json is invalid.", "Reinstall psychoengine-plugin.")
  }
  if (typeof raw.signingKeySha256 !== "string" || !HEX64.test(raw.signingKeySha256)) {
    throw psychoError("INSTALL_FAILED", "manifest/psychoengine.json has an invalid signing key digest.", "Reinstall psychoengine-plugin.")
  }
  if (!Array.isArray(raw.operations)) throw psychoError("INSTALL_FAILED", "manifest/psychoengine.json has no operations list.", "Reinstall psychoengine-plugin.")
  const targets: Partial<Record<PlatformKey, TargetPin>> = {}
  for (const key of ["darwin-arm64", "darwin-x64", "linux-x64-gnu", "win32-x64"] as const) {
    const value = raw.targets[key]
    if (value === undefined) continue
    if (!isRecord(value)) throw psychoError("INSTALL_FAILED", `manifest/psychoengine.json target ${key} is invalid.`, "Reinstall psychoengine-plugin.")
    const { target, archive, format, url, archiveBytes, archiveSha256, rootDir, executable, distribution, files } = value
    if (typeof target !== "string" || typeof archive !== "string" || archive.includes("/") || typeof rootDir !== "string" || rootDir.includes("/")) {
      throw psychoError("INSTALL_FAILED", `manifest/psychoengine.json target ${key} has bad names.`, "Reinstall psychoengine-plugin.")
    }
    if (format !== "tar.gz" && format !== "zip") {
      throw psychoError("INSTALL_FAILED", `manifest/psychoengine.json target ${key} has an unsupported format.`, "Reinstall psychoengine-plugin.")
    }
    if (typeof archiveBytes !== "number" || !Number.isInteger(archiveBytes) || archiveBytes <= 0 || typeof archiveSha256 !== "string" || !HEX64.test(archiveSha256)) {
      throw psychoError("INSTALL_FAILED", `manifest/psychoengine.json target ${key} has invalid archive metadata.`, "Reinstall psychoengine-plugin.")
    }
    if (!isRecord(files)) throw psychoError("INSTALL_FAILED", `manifest/psychoengine.json target ${key} lacks pinned files.`, "Reinstall psychoengine-plugin.")
    const exeRel = format === "zip" ? "bin/pe.exe" : "bin/pe"
    const executablePin = parseFilePin(executable, `${key}.executable`, exeRel)
    const distributionPin = parseFilePin(distribution, `${key}.distribution`, "distribution.json")
    const parsedFiles: Record<string, FilePin> = {
      [exeRel]: executablePin,
      "distribution.json": distributionPin,
    }
    for (const rel of FILES) {
      parsedFiles[rel] = parseFilePin(files[rel], `${key}.files.${rel}`, rel)
    }
    targets[key] = {
      target,
      archive,
      format,
      url: validUrl(url, `${key}.url`),
      archiveBytes,
      archiveSha256,
      rootDir,
      executable: executablePin,
      distribution: distributionPin,
      files: parsedFiles,
    }
  }
  return {
    schema: 1,
    app: "psychoengine",
    version: raw.version,
    release: typeof raw.release === "string" ? raw.release : `v${raw.version}`,
    repo: typeof raw.repo === "string" ? raw.repo : "JackShort/PsychoEngine",
    upstream: typeof raw.upstream === "string" ? raw.upstream : "https://github.com/JackShort/PsychoEngine",
    licence: typeof raw.licence === "string" ? raw.licence : "MIT",
    signingKeySha256: raw.signingKeySha256,
    registrySchema: typeof raw.registrySchema === "string" ? raw.registrySchema : "",
    pinnedAt: typeof raw.pinnedAt === "string" ? raw.pinnedAt : "",
    operations: raw.operations.filter(isRecord).map((entry) => ({
      name: String(entry.name ?? ""),
      class: String(entry.class ?? ""),
      effect: String(entry.effect ?? ""),
      grant: String(entry.grant ?? ""),
    })),
    targets,
  }
}

export function readPsychoPin(packageRoot: string): PsychoPin | undefined {
  const path = join(packageRoot, "manifest", "psychoengine.json")
  if (!existsSync(path)) return undefined
  return parsePsychoPin(JSON.parse(readFileSync(path, "utf8")))
}

export function installRootFor(cacheRoot: string, version: string, key: PlatformKey, rootDir: string): string {
  return join(cacheRoot, "native", version, key, rootDir)
}

export function verifyTargetDir(dir: string, pin: TargetPin): { readonly ok: true; readonly pePath: string } | { readonly ok: false; readonly reason: string } {
  for (const [rel, expected] of Object.entries(pin.files)) {
    const filePath = join(dir, rel)
    if (!existsSync(filePath)) return { ok: false, reason: `${rel} is missing` }
    const stat = lstatSync(filePath)
    if (!stat.isFile() || stat.isSymbolicLink()) return { ok: false, reason: `${rel} is not a regular file` }
    if (stat.size !== expected.bytes) return { ok: false, reason: `${rel} size ${stat.size} does not match ${expected.bytes}` }
    if (sha256File(filePath) !== expected.sha256) return { ok: false, reason: `${rel} SHA-256 does not match the pin` }
  }
  const distributionPath = join(dir, "distribution.json")
  let distribution: unknown
  try {
    distribution = JSON.parse(readFileSync(distributionPath, "utf8"))
  } catch {
    return { ok: false, reason: "distribution.json is not valid JSON" }
  }
  if (!isRecord(distribution) || distribution.schema !== "psychoengine.distribution.v1" || distribution.target !== pin.target || !isRecord(distribution.files)) {
    return { ok: false, reason: "distribution.json does not describe this release" }
  }
  for (const rel of Object.keys(pin.files)) {
    if (rel === "distribution.json") continue
    const listed = distribution.files[rel]
    const expected = pin.files[rel]
    if (!isRecord(listed) || listed.bytes !== expected.bytes || listed.sha256 !== expected.sha256) {
      return { ok: false, reason: `distribution.json differs from the pin for ${rel}` }
    }
  }
  const dispatcher = join(dir, "DISPATCHER")
  if (existsSync(dispatcher)) {
    const lines = readFileSync(dispatcher, "utf8").split(/\r?\n/)
    if (lines[0] !== "psychoengine.dispatch.v1" || lines[2] !== pin.executable.sha256) {
      return { ok: false, reason: "DISPATCHER does not name the pinned pe binary" }
    }
  }
  return { ok: true, pePath: join(dir, pin.executable.relPath) }
}

async function fetchToFile(
  url: string,
  dest: string,
  expectedBytes: number,
  expectedSha256: string,
  fetchImpl: typeof fetch,
  signal?: AbortSignal,
): Promise<void> {
  await mkdir(dirname(dest), { recursive: true })
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener("abort", onAbort, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  const bump = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => controller.abort(new Error("stalled")), DEFAULT_STALL_MS)
  }
  bump()
  try {
    const response = await fetchImpl(url, { redirect: "follow", signal: controller.signal, headers: { "user-agent": `psychoengine-plugin/${VERSION}` } })
    if (!response.ok || response.body === null) {
      throw psychoError("INSTALL_FAILED", `downloading PsychoEngine failed with HTTP ${response.status}.`, "Retry /psychoengine-install, or install pe manually.")
    }
    const hash = createHash("sha256")
    let received = 0
    const reader = response.body.getReader()
    const stream = new Readable({
      async read() {
        try {
          const { done, value } = await reader.read()
          bump()
          if (done) {
            this.push(null)
            return
          }
          received += value.byteLength
          hash.update(value)
          this.push(Buffer.from(value))
        } catch (error) {
          this.destroy(error instanceof Error ? error : new Error(String(error)))
        }
      },
    })
    await pipeline(stream, createWriteStream(dest, { mode: 0o600 }))
    if (received !== expectedBytes || hash.digest("hex") !== expectedSha256) {
      throw psychoError("BINARY_UNVERIFIED", "the downloaded PsychoEngine archive failed size or SHA-256 verification.", "Retry /psychoengine-install.")
    }
  } catch (error) {
    await rm(dest, { force: true }).catch(() => undefined)
    if (error instanceof Error && "code" in error) throw error
    throw psychoError("INSTALL_FAILED", `downloading PsychoEngine failed (${error instanceof Error ? error.message : String(error)}).`, "Retry /psychoengine-install, or install pe manually.")
  } finally {
    if (timer) clearTimeout(timer)
    signal?.removeEventListener("abort", onAbort)
  }
}

function checkLinuxMissingLibs(pePath: string): readonly string[] {
  if (process.platform !== "linux") return []
  const result = spawnSync("ldd", [pePath], { encoding: "utf8" })
  if (result.status !== 0 || !result.stdout) return []
  const missing = new Set<string>()
  for (const line of result.stdout.split("\n")) {
    const match = /^\s*([^\s]+)\s+=>\s+not found\b/.exec(line)
    if (match?.[1]) missing.add(match[1])
  }
  return [...missing].sort()
}

export async function installPsychoEngine(options: {
  readonly pin: PsychoPin
  readonly key: PlatformKey
  readonly cacheRoot: string
  readonly fetchImpl?: typeof fetch
  readonly signal?: AbortSignal
}): Promise<{ readonly pePath: string }> {
  const target = options.pin.targets[options.key]
  if (target === undefined) {
    throw psychoError("UNSUPPORTED_PLATFORM", `there is no pinned PsychoEngine build for ${options.key}.`, "Set the path option to your own pe binary.")
  }
  const destRoot = installRootFor(options.cacheRoot, options.pin.version, options.key, target.rootDir)
  if (existsSync(destRoot)) {
    const verified = verifyTargetDirVerified(destRoot, target, options.pin.version)
    if (verified.ok) return { pePath: verified.pePath }
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const stage = join(options.cacheRoot, "native", options.pin.version, options.key, `.stage-${randomUUID()}`)
  const archivePath = join(stage, target.archive)
  await mkdir(stage, { recursive: true })
  try {
    await fetchToFile(target.url, archivePath, target.archiveBytes, target.archiveSha256, fetchImpl, options.signal)
    if (target.format === "zip") {
      if (process.platform === "win32") {
        execFileSync("tar", ["-xf", archivePath, "-C", stage], { stdio: "pipe" })
      } else {
        execFileSync("unzip", ["-q", "-o", archivePath, "-d", stage], { stdio: "pipe" })
      }
    } else {
      execFileSync("tar", ["-xzf", archivePath, "-C", stage], { stdio: "pipe" })
    }
    const unpacked = join(stage, target.rootDir)
    const verified = verifyTargetDirVerified(unpacked, target, options.pin.version)
    if (!verified.ok) {
      throw psychoError("BINARY_UNVERIFIED", `unpacked PsychoEngine failed verification (${verified.reason}).`, "Retry /psychoengine-install.")
    }
    if (process.platform !== "win32") await chmod(verified.pePath, 0o755)
    const missingLibs = checkLinuxMissingLibs(verified.pePath)
    if (missingLibs.length > 0) {
      throw psychoError(
        "INSTALL_FAILED",
        `PsychoEngine needs Linux libraries this machine lacks: ${missingLibs.join(", ")}.`,
        "Install the missing libraries, then run /psychoengine-install.",
      )
    }
    await rm(destRoot, { recursive: true, force: true })
    await mkdir(dirname(destRoot), { recursive: true })
    await rename(unpacked, destRoot)
    const final = verifyTargetDirVerified(destRoot, target, options.pin.version)
    if (!final.ok) throw psychoError("BINARY_UNVERIFIED", `installed PsychoEngine failed post-move verification (${final.reason}).`, "Run /psychoengine-install.")
    return { pePath: final.pePath }
  } finally {
    await rm(stage, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** verifyTargetDir plus the expected release version recorded in distribution.json. */
export function verifyTargetDirVerified(
  dir: string,
  pin: TargetPin,
  version: string,
): { readonly ok: true; readonly pePath: string } | { readonly ok: false; readonly reason: string } {
  const checked = verifyTargetDir(dir, pin)
  if (!checked.ok) return checked
  try {
    const distribution = JSON.parse(readFileSync(join(dir, "distribution.json"), "utf8")) as { readonly version?: unknown }
    if (distribution.version !== version) return { ok: false, reason: `distribution.json names version ${String(distribution.version)}, not ${version}` }
  } catch {
    return { ok: false, reason: "distribution.json could not be read" }
  }
  return checked
}
