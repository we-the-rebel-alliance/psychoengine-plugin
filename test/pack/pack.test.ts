import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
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
    expect(pkg.version).toBe("0.0.1")
    expect(pkg.dependencies).toBeUndefined()
    expect(pkg.peerDependencies).toBeUndefined()
    expect(pkg.files).toContain("manifest")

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
      const text = execFileSync("tar", ["-xzOf", tarball, `package/dist/${name}`], { encoding: "utf8" })
      expect(text, name).not.toMatch(/from\s+["']\.\.?\//)
      expect(text, name).not.toMatch(/import\(\s*["']\.\.?\//)
    }
    const tui = execFileSync("tar", ["-xzOf", tarball, "package/dist/tui.js"], { encoding: "utf8" })
    expect(Buffer.byteLength(tui)).toBeLessThan(30 * 1024)
    expect(tui).not.toContain("zod")
  })

  test("NOTICE carries upstream attributions and the inlined package licences", () => {
    const notice = execFileSync("tar", ["-xzOf", tarball, "package/NOTICE"], { encoding: "utf8" })
    expect(notice).toContain("Upstream PsychoEngine attributions")
    expect(notice).toContain("Copyright (c) 2026 John Osman-Short")
    expect(notice).toContain("Node.js, Playwright Core and Chromium are provisioned separately")
    expect(notice).toContain("@we-the-rebel-alliance/plugin-contract 0.0.0-beta (MIT)")
    expect(notice).toContain("yaml 2.9.1 (ISC)")
    expect(notice).toContain("Public Suffix List (MPL-2.0)")
  })
})
