import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../..", import.meta.url))
const work = realpathSync(mkdtempSync(join(realpathSync("/tmp"), "pe-pack-")))

const tarball = (() => {
  chmodSync(join(root, "bin", "mcp.mjs"), 0o755)
  const out = execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", work], { cwd: root, encoding: "utf8" })
  return join(work, out.trim().split("\n").at(-1)!)
})()

beforeAll(() => {
  if (!existsSync(join(root, "dist", "index.js"))) execFileSync("node", ["scripts/build.mjs"], { cwd: root })
  mkdirSync(join(work, "unpacked"), { recursive: true })
  execFileSync("tar", ["-xzf", tarball, "-C", join(work, "unpacked")])
})

afterAll(() => rmSync(work, { recursive: true, force: true }))

describe("packed tarball", () => {
  test("ships dist bundles, bin wrapper, manifest pin, skills, assets and metadata without src or upstream payloads", () => {
    const listed = execFileSync("tar", ["-tzf", tarball], { encoding: "utf8" })
      .split("\n")
      .filter(Boolean)
      .map((line) => line.replace(/^package\//, ""))
    for (const wanted of [
      "dist/index.js",
      "dist/tui.js",
      "bin/mcp.mjs",
      "manifest/psychoengine.json",
      "NOTICE",
      "README.md",
      "LICENSE",
      "CHANGELOG.md",
      "skills/psychoengine/SKILL.md",
      "skills/psychoengine/references/preview.md",
      "skills/psychoengine/references/directing.md",
      "skills/psychoengine/references/diagnostics.md",
      "presentation.v1.json",
      "assets/icon.svg",
      "assets/icon-128.png",
      "assets/icon-256.png",
    ]) {
      expect(listed, wanted).toContain(wanted)
    }
    expect(listed.filter((file) => file.startsWith("src/"))).toEqual([])
    expect(listed.filter((file) => file.endsWith(".d.ts"))).toEqual([])
    expect(listed.filter((file) => /\.(?:wasm|tar\.gz|tgz|zip|xz|zst)$/i.test(file))).toEqual([])
    expect(listed.filter((file) => /(?:^|\/)(?:pe|pe\.exe|player_bg\.wasm|distribution\.json)$/.test(file))).toEqual([])
    expect(listed.filter((file) => /(?:^|\/)(?:node|chrome|chromium)(?:\.exe)?$/.test(file))).toEqual([])
    expect(listed.filter((file) => file.startsWith("docs/") || file.startsWith("test/"))).toEqual([])

    const pkg = JSON.parse(execFileSync("tar", ["-xzOf", tarball, "package/package.json"], { encoding: "utf8" }))
    expect(pkg.private).toBe(true)
    expect(pkg.version).toBe("0.0.0-beta.4")
    expect(pkg.dependencies).toBeUndefined()
    expect(pkg.peerDependencies).toBeUndefined()
    expect(pkg.files).toContain("manifest")
    expect(pkg.files).toContain("presentation.v1.json")
    expect(pkg.capabilities.version).toBe(2)
    expect(pkg.capabilities.plugin.host).toEqual({ opencode: "2.6.7", tested: [] })
    expect(pkg.capabilities.accounts).toBeUndefined()
    expect(pkg.capabilities.sources).toEqual([])
    expect(pkg.capabilities.actions).toEqual([])
    expect(pkg.capabilities.methods["mcp:*"]).toBeUndefined()
    const presentation = JSON.parse(execFileSync("tar", ["-xzOf", tarball, "package/presentation.v1.json"], { encoding: "utf8" }))
    expect(presentation.schemaVersion).toBe(1)
    expect(presentation.connection).toBeUndefined()
    for (const [name, method] of Object.entries(pkg.capabilities.methods) as [string, { class: string; effect?: string }][]) {
      if (name === "status" || name === "report" || name === "mcp:*") continue
      const expected = method.class === "read" ? undefined : "ask"
      expect(method.effect, name).toBe(expected)
    }
    expect(pkg.capabilities.methods["mcp:fab_acquire"]).toMatchObject({ class: "share", effect: "ask" })
    expect(pkg.capabilities.methods["mcp:fab_credits"]).toMatchObject({ class: "read" })
    expect(pkg.capabilities.methods["mcp:call"]?.operations).toContain("fab.acquire")

    const pin = JSON.parse(execFileSync("tar", ["-xzOf", tarball, "package/manifest/psychoengine.json"], { encoding: "utf8" }))
    expect(pin.version).toBe("0.2.2")
    expect(Object.keys(pin.targets).sort()).toEqual(["darwin-arm64", "darwin-x64", "linux-x64-gnu", "win32-x64"])
    for (const target of Object.values(pin.targets) as { url: string; archiveSha256: string; executable: { sha256: string } }[]) {
      expect(target.url).toStartWith("https://github.com/JackShort/PsychoEngine/releases/download/v0.2.2/")
      expect(target.archiveSha256).toMatch(/^[a-f0-9]{64}$/)
      expect(target.executable.sha256).toMatch(/^[a-f0-9]{64}$/)
    }

    const listing = execFileSync("tar", ["-tvzf", tarball, "package/bin/mcp.mjs"], { encoding: "utf8" })
    expect(listing.trim()).toStartWith("-rwxr-xr-x")
  })

  test("bundles are self-contained and TUI bundle stays compact", () => {
    for (const name of ["index.js", "tui.js"]) {
      const text = execFileSync("tar", ["-xzOf", tarball, `package/dist/${name}`], { encoding: "utf8", maxBuffer: 2 * 1024 * 1024 })
      expect(text, name).not.toMatch(/from\s+["']\.\.?\//)
      expect(text, name).not.toMatch(/import\(\s*["']\.\.?\//)
    }
    const tui = execFileSync("tar", ["-xzOf", tarball, "package/dist/tui.js"], { encoding: "utf8", maxBuffer: 2 * 1024 * 1024 })
    expect(Buffer.byteLength(tui)).toBeLessThan(30 * 1024)
    expect(tui).not.toContain("zod")
  })

  test("installs cleanly from the local tarball with no runtime dependencies and resolves its declared exports", () => {
    const clean = join(work, "clean-install")
    mkdirSync(clean, { recursive: true })
    writeFileSync(join(clean, "package.json"), JSON.stringify({ name: "pack-clean-install", private: true, version: "0.0.0" }))
    execFileSync("npm", ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--no-package-lock", tarball], { cwd: clean, encoding: "utf8", timeout: 60_000 })
    const installed = join(clean, "node_modules", "@we-the-rebel-alliance", "psychoengine-plugin")
    expect(existsSync(installed)).toBe(true)
    expect(JSON.parse(readFileSync(join(installed, "package.json"), "utf8")).version).toBe("0.0.0-beta.4")
    const resolve = createRequire(join(installed, "package.json")).resolve
    for (const [subpath, relative] of [
      ["package.json", "package.json"],
      ["presentation.v1.json", "presentation.v1.json"],
      ["icon.svg", join("assets", "icon.svg")],
      ["icon-128.png", join("assets", "icon-128.png")],
      ["icon-256.png", join("assets", "icon-256.png")],
      ["server", join("dist", "index.js")],
      ["tui", join("dist", "tui.js")],
    ] as const) {
      expect(resolve(`@we-the-rebel-alliance/psychoengine-plugin/${subpath}`), subpath).toBe(join(installed, relative))
    }
  })

  test("NOTICE carries upstream attributions and the inlined package licences", () => {
    const notice = execFileSync("tar", ["-xzOf", tarball, "package/NOTICE"], { encoding: "utf8" })
    expect(notice).toContain("Upstream PsychoEngine attributions")
    expect(notice).toContain("Copyright (c) 2026 John Osman-Short")
    expect(notice).toContain("Node.js, Playwright Core and Chromium are provisioned separately")
    expect(notice).toContain("@we-the-rebel-alliance/plugin-contract 0.0.0-beta.7 (MIT)")
    expect(notice).toContain("yaml 2.9.1 (ISC)")
    expect(notice).toContain("Public Suffix List (MPL-2.0)")
  })
})
