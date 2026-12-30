import { createHash, generateKeyPairSync, sign } from "node:crypto"
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { afterAll, describe, expect, test } from "vitest"
import {
  parsePsychoPin,
  platformKey,
  readPsychoPin,
  verifyTargetDir,
  verifyTargetDirVerified,
  type TargetPin,
} from "../../src/provider/native.js"
import { checkArchiveEntry, classifyOperation, methodsFromOperations, parseSums, verifyReleaseSignature } from "../../scripts/pin.mjs"

const root = fileURLToPath(new URL("../../", import.meta.url))
const manifestRaw = JSON.parse(readFileSync(join(root, "manifest", "psychoengine.json"), "utf8"))
const work = mkdtempSync(join(tmpdir(), "pe-native-unit-"))
afterAll(() => rmSync(work, { recursive: true, force: true }))

const sha256 = (data: Buffer | string) => createHash("sha256").update(data).digest("hex")

describe("pin parsing and platform keys", () => {
  test("parses the committed manifest for all four targets", () => {
    const pin = readPsychoPin(root)
    expect(pin?.version).toBe("0.2.2")
    expect(pin?.release).toBe("v0.2.2")
    expect(pin?.app).toBe("psychoengine")
    expect(Object.keys(pin?.targets ?? {}).sort()).toEqual(["darwin-arm64", "darwin-x64", "linux-x64-gnu", "win32-x64"])
    expect(pin?.operations).toHaveLength(317)
    expect(pin?.targets["win32-x64"]?.executable.relPath).toBe("bin/pe.exe")
    expect(pin?.targets["darwin-arm64"]?.executable.relPath).toBe("bin/pe")
    expect(pin?.targets["darwin-x64"]?.archive).toBe("psychoengine-0.2.2-macos-x64.tar.gz")
    expect(pin?.targets["linux-x64-gnu"]?.archive).toBe("psychoengine-0.2.2-linux-x64.tar.gz")
    expect(pin?.targets["win32-x64"]?.archive).toBe("psychoengine-0.2.2-windows-x64.zip")
    expect(readPsychoPin(join(work, "missing"))).toBeUndefined()
  })

  test("rejects a pin with a foreign URL, bad digest, bad path or wrong app", () => {
    const badUrl = structuredClone(manifestRaw)
    badUrl.targets["darwin-arm64"].url = "https://evil.example/psychoengine.tar.gz"
    expect(() => parsePsychoPin(badUrl)).toThrow(/outside github\.com/)

    const badDigest = structuredClone(manifestRaw)
    badDigest.targets["darwin-arm64"].archiveSha256 = "abc"
    expect(() => parsePsychoPin(badDigest)).toThrow(/archive metadata/)

    const badPath = structuredClone(manifestRaw)
    badPath.targets["darwin-arm64"].executable.relPath = "../pe"
    expect(() => parsePsychoPin(badPath)).toThrow(/unsafe path|names/)

    const badApp = structuredClone(manifestRaw)
    badApp.app = "baku"
    expect(() => parsePsychoPin(badApp)).toThrow(/invalid/)

    const badKey = structuredClone(manifestRaw)
    badKey.signingKeySha256 = "not-a-digest"
    expect(() => parsePsychoPin(badKey)).toThrow(/signing key/)
  })

  test("maps the four supported platforms and refuses the rest", () => {
    expect(platformKey("darwin", "arm64")).toBe("darwin-arm64")
    expect(platformKey("darwin", "x64")).toBe("darwin-x64")
    expect(platformKey("linux", "x64")).toBe("linux-x64-gnu")
    expect(platformKey("win32", "x64")).toBe("win32-x64")
    expect(platformKey("linux", "arm64")).toBeUndefined()
    expect(platformKey("freebsd", "x64")).toBeUndefined()
  })
})

describe("target directory verification", () => {
  function fixture(): { dir: string; pin: TargetPin; distribution: { schema: string; version: string; target: string; files: Record<string, { bytes: number; sha256: string; exec?: boolean }> } } {
    const dir = join(work, `install-${Math.random().toString(16).slice(2)}`)
    mkdirSync(join(dir, "bin"), { recursive: true })
    mkdirSync(join(dir, "target", "client"), { recursive: true })
    const pe = Buffer.from("fake pe binary\n")
    const wasm = Buffer.from("fake wasm payload\n")
    writeFileSync(join(dir, "bin", "pe"), pe)
    chmodSync(join(dir, "bin", "pe"), 0o755)
    writeFileSync(join(dir, "target", "client", "player_bg.wasm"), wasm)
    const distribution = {
      schema: "psychoengine.distribution.v1",
      version: "0.2.2",
      target: "macos-arm64",
      files: {
        "bin/pe": { bytes: pe.length, sha256: sha256(pe), exec: true },
        "target/client/player_bg.wasm": { bytes: wasm.length, sha256: sha256(wasm), exec: false },
      },
    }
    const distributionBytes = Buffer.from(`${JSON.stringify(distribution, null, 2)}\n`)
    writeFileSync(join(dir, "distribution.json"), distributionBytes)
    writeFileSync(join(dir, "DISPATCHER"), `psychoengine.dispatch.v1\n0.2.2\n${sha256(pe)}\n`)
    const pin: TargetPin = {
      target: "macos-arm64",
      archive: "psychoengine-0.2.2-macos-arm64.tar.gz",
      format: "tar.gz",
      url: "https://github.com/JackShort/PsychoEngine/releases/download/v0.2.2/psychoengine-0.2.2-macos-arm64.tar.gz",
      archiveBytes: 1,
      archiveSha256: "a".repeat(64),
      rootDir: "psychoengine",
      executable: { relPath: "bin/pe", bytes: pe.length, sha256: sha256(pe) },
      distribution: { relPath: "distribution.json", bytes: distributionBytes.length, sha256: sha256(distributionBytes) },
      files: {
        "bin/pe": { relPath: "bin/pe", bytes: pe.length, sha256: sha256(pe) },
        "distribution.json": { relPath: "distribution.json", bytes: distributionBytes.length, sha256: sha256(distributionBytes) },
        "target/client/player_bg.wasm": { relPath: "target/client/player_bg.wasm", bytes: wasm.length, sha256: sha256(wasm) },
      },
    }
    return { dir, pin, distribution }
  }

  test("accepts a matching directory and rejects tampering, links and missing files", () => {
    const { dir, pin } = fixture()
    const ok = verifyTargetDir(dir, pin)
    expect(ok).toEqual({ ok: true, pePath: join(dir, "bin", "pe") })
    expect(verifyTargetDirVerified(dir, pin, "0.2.2").ok).toBe(true)
    expect(verifyTargetDirVerified(dir, pin, "0.2.3")).toMatchObject({ ok: false, reason: expect.stringContaining("0.2.3") })

    const tampered = fixture()
    writeFileSync(join(tampered.dir, "target", "client", "player_bg.wasm"), "tampered\n")
    expect(verifyTargetDir(tampered.dir, tampered.pin)).toMatchObject({ ok: false, reason: expect.stringContaining("does not match") })

    const missing = fixture()
    rmSync(join(missing.dir, "bin", "pe"))
    expect(verifyTargetDir(missing.dir, missing.pin)).toMatchObject({ ok: false, reason: "bin/pe is missing" })

    const link = fixture()
    rmSync(join(link.dir, "target", "client", "player_bg.wasm"))
    symlinkSync(join(link.dir, "bin", "pe"), join(link.dir, "target", "client", "player_bg.wasm"))
    expect(verifyTargetDir(link.dir, link.pin)).toMatchObject({ ok: false, reason: expect.stringContaining("not a regular file") })

    const badDispatcher = fixture()
    writeFileSync(join(badDispatcher.dir, "DISPATCHER"), `psychoengine.dispatch.v1\n0.2.2\n${"b".repeat(64)}\n`)
    expect(verifyTargetDir(badDispatcher.dir, badDispatcher.pin)).toMatchObject({ ok: false, reason: "DISPATCHER does not name the pinned pe binary" })

    const badDistribution = fixture()
    writeFileSync(join(badDistribution.dir, "distribution.json"), "{}")
    expect(verifyTargetDir(badDistribution.dir, badDistribution.pin).ok).toBe(false)
  })
})

describe("pin script helpers", () => {
  test("archive entries must stay beneath psychoengine without traversal", () => {
    expect(() => checkArchiveEntry("psychoengine/bin/pe")).not.toThrow()
    expect(() => checkArchiveEntry("psychoengine/target/client/player_bg.wasm")).not.toThrow()
    for (const bad of ["/psychoengine/bin/pe", "psychoengine/../evil", "psychoengine/./bin/pe", "other/bin/pe", "psychoengine\\..\\evil", "psychoengine/a//b"]) {
      expect(() => checkArchiveEntry(bad), bad).toThrow()
    }
  })

  test("verifies the release signature and refuses a tampered checksum file or wrong key", () => {
    const pem = manifestRaw.signingPublicKeyPem as string
    const sumsText = readFileSync(join(root, "test", "fixtures", "SHA256SUMS"), "utf8")
    const signature = readFileSync(join(root, "test", "fixtures", "SHA256SUMS.sig"))
    const sums = parseSums(sumsText)
    expect(verifyReleaseSignature({ sumsText, sums, signature, publicKeyPem: pem })).toBe(manifestRaw.signingKeySha256)
    const tampered = sumsText.replace(
      "21bb13b0d2417d25a92ca93e4189e0fe81a6c62500e833231c781854aa9e6b6a  psychoengine-0.2.2-linux-x64.tar.gz",
      "31bb13b0d2417d25a92ca93e4189e0fe81a6c62500e833231c781854aa9e6b6a  psychoengine-0.2.2-linux-x64.tar.gz",
    )
    expect(tampered).not.toBe(sumsText)
    expect(() => verifyReleaseSignature({ sumsText: tampered, sums: parseSums(tampered), signature, publicKeyPem: pem })).toThrow(/did not verify/)
    expect(() => parseSums("not a sums line")).toThrow()
    expect(() => verifyReleaseSignature({ sumsText, sums, signature, publicKeyPem: "not a key" })).toThrow()
  })

  test("verifies a synthetic release signature and refuses a tampered checksum file or wrong key", () => {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 4096 })
    const pem = publicKey.export({ type: "spki", format: "pem" }).toString()
    const sumsText = `${sha256("synthetic archive")}  psychoengine-0.2.2-linux-x64.tar.gz\n${sha256(pem)}  signing-public.pem\n`
    const sums = parseSums(sumsText)
    const signature = sign("sha256", Buffer.from(sumsText), privateKey)
    expect(verifyReleaseSignature({ sumsText, sums, signature, publicKeyPem: pem })).toBe(sha256(pem))
    expect(() => verifyReleaseSignature({ sumsText: `${sumsText}\n`, sums, signature, publicKeyPem: pem })).toThrow()
    expect(() => parseSums("not a sums line")).toThrow()
    expect(() => verifyReleaseSignature({ sumsText, sums, signature, publicKeyPem: "not a key" })).toThrow()
  })

  test("classifies operations conservatively and builds a collision-free method table", () => {
    expect(classifyOperation({ name: "guide", grant: "", effect: "read" })).toBe("read")
    expect(classifyOperation({ name: "script.run", grant: "execute", effect: "program" })).toBe("admin")
    expect(classifyOperation({ name: "script.submit", grant: "execute", effect: "job" })).toBe("admin")
    expect(classifyOperation({ name: "native.run", grant: "native", effect: "native" })).toBe("admin")
    expect(classifyOperation({ name: "scene.patch", grant: "stage", effect: "edit" })).toBe("write")
    expect(classifyOperation({ name: "render.capture", grant: "execute", effect: "capture" })).toBe("export")
    expect(classifyOperation({ name: "render.close", grant: "execute", effect: "capture" })).toBe("delete")
    expect(classifyOperation({ name: "session.close", grant: "read", effect: "close" })).toBe("delete")
    expect(classifyOperation({ name: "plugin.package.publish", grant: "commit", effect: "checkout" })).toBe("export")
    expect(classifyOperation({ name: "view.diagnose", grant: "execute", effect: "test" })).toBe("export")
    expect(classifyOperation({ name: "plugin.cook", grant: "execute", effect: "test" })).toBe("write")
    expect(classifyOperation({ name: "publish.plan", grant: "read", effect: "read" })).toBe("send")
    expect(classifyOperation({ name: "export.web", grant: "execute", effect: "export" })).toBe("export")
    expect(classifyOperation({ name: "job.wait", grant: "execute", effect: "wait" })).toBe("read")
    expect(classifyOperation({ name: "scene.plan", grant: "stage", effect: "preview" })).toBe("read")
    const methods = methodsFromOperations([
      { name: "fab.acquire", class: "write", effect: "acquire", grant: "acquire" },
      { name: "fab.credits", class: "read", effect: "read", grant: "read" },
      { name: "script.run", class: "admin", effect: "program", grant: "execute" },
      { name: "scene.query", class: "read", effect: "read", grant: "read" },
    ])
    expect(methods["mcp:call"]).toMatchObject({ class: "admin", operations: ["fab.acquire", "fab.credits", "scene.query", "script.run"] })
    expect(methods["mcp:call"].effect).toBeUndefined()
    expect(methods["mcp:script_run"]).toMatchObject({ class: "admin", operations: ["script.run"] })
    expect(methods["mcp:script_run"].effect).toBeUndefined()
    expect(methods["mcp:scene_query"]).toEqual({ class: "read", accounts: "none", operations: ["scene.query"] })
    expect(methods["mcp:fab_acquire"]).toMatchObject({ class: "share", operations: ["fab.acquire"] })
    expect(methods["mcp:fab_acquire"].effect).toBeUndefined()
    expect(methods["mcp:fab_credits"]).toMatchObject({ class: "read", operations: ["fab.credits"] })
    const credits = methods["mcp:fab_credits"] as { description?: string; effect?: string }
    expect(credits.effect).toBeUndefined()
    expect(credits.description).toContain("does not acquire assets")
    expect(methods["mcp:*"]).toBeUndefined()
  })
})
