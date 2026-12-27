// Pins the JackShort/PsychoEngine release into manifest/psychoengine.json and refreshes
// capabilities.methods in package.json from the release's own docs/api.json.
//
//   node scripts/pin.mjs [--refresh] [--release-dir DIR]
//
// The script verifies the release RSA-SHA256 signature (SHA256SUMS.sig against signing-public.pem), every archive
// SHA-256 and byte size, archive entry safety (no symlinks, special files or path traversal), and the extracted
// runtime hashes (bin/pe, distribution.json and the core player files). No upstream binary or Wasm payload is written
// to the repository.
import { execFileSync } from "node:child_process"
import { createHash, createPublicKey, verify as verifySignature } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("..", import.meta.url))
const PKG_PATH = join(root, "package.json")
const MANIFEST_PATH = join(root, "manifest", "psychoengine.json")
const REPO = "JackShort/PsychoEngine"
const VERSION = "0.2.2"
const RELEASE = `v${VERSION}`
const BASE = `https://github.com/${REPO}/releases/download/${RELEASE}`

const TARGETS = [
  { key: "darwin-arm64", target: "macos-arm64", archive: `psychoengine-${VERSION}-macos-arm64.tar.gz`, format: "tar.gz", exe: "bin/pe" },
  { key: "darwin-x64", target: "macos-x64", archive: `psychoengine-${VERSION}-macos-x64.tar.gz`, format: "tar.gz", exe: "bin/pe" },
  { key: "linux-x64-gnu", target: "linux-x64", archive: `psychoengine-${VERSION}-linux-x64.tar.gz`, format: "tar.gz", exe: "bin/pe" },
  { key: "win32-x64", target: "windows-x64", archive: `psychoengine-${VERSION}-windows-x64.zip`, format: "zip", exe: "bin/pe.exe" },
]

/** The runtime files extracted from every archive and pinned by byte size and SHA-256. */
const PINNED_FILES = [
  "distribution.json",
  "target/client/player_bg.wasm",
  "target/client/player.js",
  "web/runtime.mjs",
  "skills/psychoengine/SKILL.md",
  "docs/api.json",
  "licenses/manifest.json",
  "scripts/install.sh",
  "scripts/install.ps1",
]

const sha256 = (data) => createHash("sha256").update(data).digest("hex")
const HEX64 = /^[a-f0-9]{64}$/

async function fetchBytes(url) {
  const response = await fetch(url, { redirect: "follow", headers: { "user-agent": `psychoengine-plugin-pin/${VERSION}` } })
  if (!response.ok) throw new Error(`${url} answered HTTP ${response.status}`)
  return Buffer.from(await response.arrayBuffer())
}

function assetReader(releaseDir) {
  if (releaseDir === undefined) return fetchBytes
  const dir = resolve(releaseDir)
  return async (url) => {
    const name = url.slice(url.lastIndexOf("/") + 1)
    const file = join(dir, name)
    if (!existsSync(file)) throw new Error(`release file ${name} is missing from ${dir}`)
    return readFileSync(file)
  }
}

/** Parses a signed SHA256SUMS file into a map of bare file name to lower-case hex digest. */
export function parseSums(text) {
  const sums = new Map()
  for (const line of text.split(/\r?\n/)) {
    if (line.trim() === "") continue
    const match = /^([a-f0-9]{64}) {2}([A-Za-z0-9._-]+)$/.exec(line)
    if (match === null) throw new Error(`SHA256SUMS holds an unexpected line: ${JSON.stringify(line)}`)
    if (sums.has(match[2])) throw new Error(`SHA256SUMS repeats ${match[2]}`)
    sums.set(match[2], match[1])
  }
  return sums
}

/** Verifies the release signature and binds the signing key to its signed digest. */
export function verifyReleaseSignature({ sumsText, sums, signature, publicKeyPem }) {
  const digest = sha256(Buffer.from(publicKeyPem))
  const listed = sums.get("signing-public.pem")
  if (listed !== digest) throw new Error("signing-public.pem does not match its SHA256SUMS entry")
  if (signature.length !== 512) throw new Error("SHA256SUMS.sig is not a 4096-bit RSA signature")
  const ok = verifySignature("sha256", Buffer.from(sumsText, "utf8"), createPublicKey(publicKeyPem), signature)
  if (!ok) throw new Error("SHA256SUMS.sig did not verify against signing-public.pem")
  return digest
}

const SAFE_ENTRY = /^psychoengine\/[A-Za-z0-9_.+@/-]+$/

/** Refuses an archive entry outside psychoengine/, with a traversal segment or a backslash. */
export function checkArchiveEntry(entry) {
  if (!SAFE_ENTRY.test(entry)) throw new Error(`unsafe archive entry ${JSON.stringify(entry)}`)
  const segments = entry.slice("psychoengine/".length).replace(/\/$/, "").split("/")
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) {
    throw new Error(`unsafe archive entry segment in ${JSON.stringify(entry)}`)
  }
}

/** Verifies every archive entry name and mode before extraction; refuses links and special files. */
function checkArchiveSafety(archive, format) {
  const names =
    format === "zip"
      ? execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" })
      : execFileSync("tar", ["-tzf", archive], { encoding: "utf8" })
  const seen = new Set()
  let entries = 0
  for (const raw of names.split(/\r?\n/)) {
    if (raw.trim() === "") continue
    checkArchiveEntry(raw)
    if (seen.has(raw)) throw new Error(`archive repeats ${raw}`)
    seen.add(raw)
    entries += 1
  }
  if (entries === 0) throw new Error(`${archive} holds no entries`)
  const listing =
    format === "zip"
      ? execFileSync("unzip", ["-Z", "-l", archive], { encoding: "utf8" })
      : execFileSync("tar", ["-tvzf", archive], { encoding: "utf8" })
  let checked = 0
  for (const line of listing.split(/\r?\n/)) {
    if (format === "zip") {
      if (!/^[-dlbcps?]/.test(line)) continue
      const kind = line[0]
      if (kind !== "-" && kind !== "d") throw new Error(`${archive} holds a link or special file: ${line}`)
      checked += 1
    } else {
      if (line.trim() === "") continue
      const kind = line[0]
      if (kind !== "-" && kind !== "d") throw new Error(`${archive} holds a link or special file: ${line}`)
      checked += 1
    }
  }
  if (checked !== entries) throw new Error(`${archive} lists ${checked} modes for ${entries} entries`)
}

const CLASS_RISK = { read: 0, write: 1, export: 2, send: 3, share:4, delete: 5, admin: 6 }
const CLASS_PREFIXES = [
  [/^(?:delete|remove|purge|trash)_/, "delete"],
  [/^(?:send|post|reply|forward|publish)_/, "send"],
  [/^share_/, "share"],
  [/^(?:export|download)_/, "export"],
  [/^(?:create|update|write|set|edit|put|patch|insert|add|modify|move|rename|upload|save)_/, "write"],
  [/^admin_/, "admin"],
]

/** Raises a class when the contract's method-name prefix rule asks for a stricter one (for example publish.plan). */
function adjustClassForName(operation, klass) {
  const bare = operation.replaceAll(".", "_")
  for (const [pattern, expected] of CLASS_PREFIXES) {
    if (pattern.test(bare) && CLASS_RISK[klass] < CLASS_RISK[expected]) return expected
  }
  return klass
}

/** Derives the contract class for one upstream registry operation. */
export function classifyOperation(command) {
  const { name, grant, effect } = command
  let klass
  if (name === "script.run" || name === "script.submit" || name === "native.run") klass = "admin"
  else if (effect === "program") klass = "admin"
  else if (effect === "read" || effect === "catalog" || effect === "preview" || effect === "wait") klass = "read"
  else if (grant === "read" && (effect === "live" || effect === "read")) klass = "read"
  else if (effect === "export" || effect === "capture") klass = name.endsWith(".close") ? "delete" : "export"
  else if (effect === "close") klass = "delete"
  else if (name === "plugin.package.publish" || name === "export.web" || name === "network.export") klass = "export"
  else if (effect === "test" && ["view.capture", "view.sheet", "view.diagnose"].includes(name)) klass = "export"
  else if (
    /(?:^|\.)(?:remove|clear|forget)$/.test(name) ||
    ["plugin.package.rollback", "runtime.close", "network.close", "render.close", "session.close"].includes(name)
  ) {
    klass = "delete"
  } else klass = "write"
  return adjustClassForName(name, klass)
}

const methodNameFor = (operation) => operation.replaceAll(".", "_")

/** Reviewed operations whose spend or licence consequences need a stricter class and a forced question. */
const REVIEWED_CLASSES = new Map([
  ["fab.acquire", "share"],
  ["network.listen", "share"],
])

const REVIEWED_DESCRIPTIONS = new Map([
  ["fab.acquire", "Acquire a Fab asset. Takes the upstream fab.acquire inputs plus requestKey. Requires a fresh confirmation every time: Fab credit price, spend bounds, measured usage and licence authority are unverified."],
  ["fab.credits", "Read-only Fab credit lookup taking no inputs; does not acquire assets, spend credits or accept licences, and claims no charge or credit price. Use fab.inspect for listings."],
])

/** Builds the mcp:<tool> method table for the manifest from the release's registry operations. */
export function methodsFromOperations(operations) {
  const names = operations.map((operation) => operation.name)
  const methods = {}
  for (const operation of [...operations].sort((left, right) => left.name.localeCompare(right.name))) {
    const method = `mcp:${methodNameFor(operation.name)}`
    const description = REVIEWED_DESCRIPTIONS.get(operation.name)
    const klass = REVIEWED_CLASSES.get(operation.name) ?? operation.class
    methods[method] = {
      class: klass,
      accounts: "none",
      operations: [operation.name],
      ...(description === undefined ? {} : { description }),
      ...(klass === "read" ? {} : { effect: "ask" }),
    }
  }
  methods["mcp:call"] = { class: "admin", accounts: "none", operations: [...names].sort(), effect: "ask" }
  return methods
}

function updatePackageMethods(operations) {
  const pkg = JSON.parse(readFileSync(PKG_PATH, "utf8"))
  const capabilities = pkg.capabilities
  if (capabilities === undefined || typeof capabilities !== "object") throw new Error("package.json has no capabilities block")
  const existing = capabilities.methods ?? {}
  const mcp = methodsFromOperations(operations)
  const next = {}
  for (const [name, item] of Object.entries(existing)) {
    if (!name.startsWith("mcp:")) next[name] = item
  }
  next.status = existing.status ?? { class: "read", accounts: "none" }
  next.report = existing.report ?? { class: "read", accounts: "none" }
  for (const name of Object.keys(mcp).sort()) next[name] = mcp[name]
  capabilities.methods = next
  writeFileSync(PKG_PATH, `${JSON.stringify(pkg, null, 2)}\n`)
  return Object.keys(next).length
}

async function readArchiveFile(archive, format, rel) {
  if (format === "zip") {
    return execFileSync("unzip", ["-p", archive, `psychoengine/${rel}`], { maxBuffer: 64 * 1024 * 1024 })
  }
  return execFileSync("tar", ["-xzOf", archive, `psychoengine/${rel}`], { maxBuffer: 64 * 1024 * 1024 })
}

async function pin({ releaseDir } = {}) {
  const read = assetReader(releaseDir)
  const [sumsBytes, signature, publicKeyPem] = await Promise.all([
    read(`${BASE}/SHA256SUMS`),
    read(`${BASE}/SHA256SUMS.sig`),
    read(`${BASE}/signing-public.pem`),
  ])
  const sumsText = sumsBytes.toString("utf8")
  const sums = parseSums(sumsText)
  const signingKeySha256 = verifyReleaseSignature({ sumsText, sums, signature, publicKeyPem: publicKeyPem.toString("utf8") })

  const targets = {}
  let operations
  let engineMeta
  const work = mkdtempSync(join(tmpdir(), "psychoengine-pin-"))
  try {
    for (const spec of TARGETS) {
      const expected = sums.get(spec.archive)
      if (expected === undefined) throw new Error(`SHA256SUMS has no digest for ${spec.archive}`)
      const archiveBytes = await read(`${BASE}/${spec.archive}`)
      if (archiveBytes.length === 0) throw new Error(`${spec.archive} is empty`)
      if (sha256(archiveBytes) !== expected) throw new Error(`${spec.archive} SHA-256 does not match SHA256SUMS`)
      const archiveFile = join(work, spec.archive)
      writeFileSync(archiveFile, archiveBytes)
      checkArchiveSafety(archiveFile, spec.format)
      const unpackDir = join(work, spec.key)
      mkdirSync(unpackDir, { recursive: true })
      if (spec.format === "zip") execFileSync("unzip", ["-q", "-o", archiveFile, "-d", unpackDir], { stdio: "pipe" })
      else execFileSync("tar", ["-xzf", archiveFile, "-C", unpackDir], { stdio: "pipe" })
      const home = join(unpackDir, "psychoengine")
      const versionText = readFileSync(join(home, "VERSION"), "utf8").trim()
      const platformText = readFileSync(join(home, "PLATFORM"), "utf8").trim()
      if (versionText !== VERSION) throw new Error(`${spec.archive} holds version ${versionText}, not ${VERSION}`)
      if (platformText !== spec.target) throw new Error(`${spec.archive} holds platform ${platformText}, not ${spec.target}`)
      const distributionRaw = readFileSync(join(home, "distribution.json"))
      const distribution = JSON.parse(distributionRaw.toString("utf8"))
      if (
        distribution.schema !== "psychoengine.distribution.v1" ||
        distribution.version !== VERSION ||
        distribution.target !== spec.target ||
        distribution.signingKey !== signingKeySha256
      ) {
        throw new Error(`${spec.archive} distribution.json does not describe ${VERSION} ${spec.target}`)
      }
      const recorded = [spec.exe, ...PINNED_FILES]
      const files = {}
      for (const rel of recorded) {
        const bytes = readFileSync(join(home, rel))
        const digest = sha256(bytes)
        if (rel === "distribution.json") {
          files[rel] = { relPath: rel, bytes: bytes.length, sha256: digest }
          continue
        }
        const entry = distribution.files[rel]
        if (entry === undefined) throw new Error(`${spec.archive} distribution.json does not list ${rel}`)
        if (entry.bytes !== bytes.length || entry.sha256 !== digest) {
          throw new Error(`${spec.archive} ${rel} does not match distribution.json`)
        }
        files[rel] = { relPath: rel, bytes: bytes.length, sha256: entry.sha256 }
      }
      if (files[spec.exe].sha256 !== readFileSync(join(home, "DISPATCHER"), "utf8").split("\n")[2]) {
        throw new Error(`${spec.archive} DISPATCHER does not name ${spec.exe}`)
      }
      const api = JSON.parse((await readArchiveFile(archiveFile, spec.format, "docs/api.json")).toString("utf8"))
      if (api.engine !== VERSION || typeof api.schema !== "string" || !HEX64.test(api.schema)) {
        throw new Error(`${spec.archive} docs/api.json holds unexpected engine metadata`)
      }
      if (api.schema !== distribution.api) throw new Error(`${spec.archive} docs/api.json schema differs from distribution.json`)
      const commands = api.commands.map((command) => ({ name: command.name, effect: command.effect, grant: command.grant }))
      if (commands.length === 0) throw new Error(`${spec.archive} docs/api.json lists no commands`)
      if (operations === undefined) operations = commands
      else if (JSON.stringify(operations) !== JSON.stringify(commands)) throw new Error(`${spec.archive} lists different operations`)
      const meta = { api: distribution.api, licenseStatus: distribution.licenseStatus }
      if (engineMeta === undefined) engineMeta = meta
      else if (JSON.stringify(engineMeta) !== JSON.stringify(meta)) throw new Error(`${spec.archive} metadata differs`)
      targets[spec.key] = {
        target: spec.target,
        archive: spec.archive,
        format: spec.format,
        url: `${BASE}/${spec.archive}`,
        archiveBytes: archiveBytes.length,
        archiveSha256: expected,
        rootDir: "psychoengine",
        executable: files[spec.exe],
        distribution: files["distribution.json"],
        files,
      }
      rmSync(unpackDir, { recursive: true, force: true })
      rmSync(archiveFile, { force: true })
      console.log(`${spec.key}: pinned ${spec.archive} (${archiveBytes.length} B) and ${Object.keys(files).length} runtime files`)
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }

  const unique = new Map()
  for (const command of operations) unique.set(command.name.replaceAll(".", "_"), command.name)
  if (unique.size !== operations.length) throw new Error("two operations collide after replacing dots with underscores")
  const classified = operations
    .map((command) => ({
      name: command.name,
      class: classifyOperation(command),
      effect: command.effect,
      grant: command.grant,
    }))
    .sort((left, right) => left.name.localeCompare(right.name))
  const pinned = {
    schema: 1,
    app: "psychoengine",
    version: VERSION,
    release: RELEASE,
    repo: REPO,
    upstream: `https://github.com/${REPO}`,
    licence: "MIT",
    upstreamCopyright: "Copyright (c) 2026 John Osman-Short",
    signingKeySha256,
    signingPublicKeyPem: publicKeyPem.toString("utf8"),
    registrySchema: engineMeta.api,
    licenseStatus: engineMeta.licenseStatus,
    pinnedAt: new Date().toISOString(),
    operations: classified,
    targets,
  }
  mkdirSync(join(root, "manifest"), { recursive: true })
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(pinned, null, 2)}\n`)
  const methodCount = updatePackageMethods(classified)
  console.log(`pinned psychoengine ${VERSION}: ${classified.length} operations, ${methodCount} manifest methods`)
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) {
  const releaseFlag = process.argv.indexOf("--release-dir")
  const releaseDir = releaseFlag === -1 ? undefined : process.argv[releaseFlag + 1]
  await pin(releaseDir === undefined ? {} : { releaseDir })
}
