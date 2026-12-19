import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"
import { describe, expect, test } from "vitest"

const root = fileURLToPath(new URL("../../", import.meta.url))
const HEADING = /^((?:@[^\s/]+\/)?\S+) (\d\S*) \(([^)]+)\)$/
const LICENSE_FILE = /^(?:licen[cs]e.*|copying.*)$/i
const HOST = ["@opencode/plugin", "@opencode/plugin/*", "@opentui/*", "solid-js", "solid-js/*"]

interface Bundled {
  readonly name: string
  readonly version: string
  readonly license: string
  readonly text: string
}

function packageAt(input: string): { readonly name: string; readonly dir: string } | undefined {
  const at = input.lastIndexOf("node_modules/")
  if (at === -1) return undefined
  const rest = input.slice(at + "node_modules/".length)
  const parts = rest.split("/")
  const name = parts[0]?.startsWith("@") === true ? `${parts[0]}/${parts[1]}` : parts[0]
  if (name === undefined || name === "") return undefined
  return { name, dir: join(root, input.slice(0, at + "node_modules/".length), name) }
}

function licenceFile(dir: string): string {
  const file = readdirSync(dir, { withFileTypes: true }).find((entry) => entry.isFile() && LICENSE_FILE.test(entry.name))
  if (file === undefined) throw new Error(`${dir} has no licence file`)
  return join(dir, file.name)
}

function packageInfo(name: string, dir: string): Bundled {
  const own = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { readonly version?: unknown; readonly license?: unknown }
  expect(typeof own.version, name).toBe("string")
  expect(typeof own.license, name).toBe("string")
  return { name, version: own.version as string, license: own.license as string, text: readFileSync(licenceFile(dir), "utf8").trim() }
}

function sections(text: string): { heading: string; body: string }[] {
  return text
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const newline = section.indexOf("\n")
      return { heading: (newline === -1 ? section : section.slice(0, newline)).trim(), body: newline === -1 ? "" : section.slice(newline + 1).trim() }
    })
}

async function bundledPackages(): Promise<Bundled[]> {
  const result = await build({
    absWorkingDir: root,
    entryPoints: { index: "src/index.ts", tui: "src/tui.ts" },
    outdir: "dist",
    bundle: true,
    splitting: false,
    format: "esm",
    platform: "node",
    target: "es2023",
    external: HOST,
    banner: { js: 'import { createRequire } from "node:module";\nconst require = createRequire(import.meta.url);' },
    legalComments: "none",
    metafile: true,
    write: false,
    logLevel: "silent",
  })
  expect(result.metafile).toBeDefined()
  const packages = new Map<string, string>()
  for (const input of Object.keys(result.metafile!.inputs)) {
    const found = packageAt(input)
    if (found !== undefined && existsSync(join(found.dir, "package.json"))) packages.set(found.name, found.dir)
  }
  return [...packages]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([name, dir]) => packageInfo(name, dir))
}

describe("NOTICE and bundled licences", () => {
  test("NOTICE carries every bundled package's version, heading and verbatim licence", async () => {
    const notice = readFileSync(join(root, "NOTICE"), "utf8")
    const packages = await bundledPackages()
    expect(packages.map((pkg) => pkg.name).sort()).toEqual(["@we-the-rebel-alliance/plugin-contract", "yaml"])
    const indirect = packageInfo("zod", join(root, "node_modules", "zod"))
    const expected = [...packages, indirect]
    const packageSections = sections(notice).filter((section) => HEADING.test(section.heading))
    expect(packageSections.map((section) => `## ${section.heading}`).sort()).toEqual(expected.map((pkg) => `## ${pkg.name} ${pkg.version} (${pkg.license})`).sort())
    for (const pkg of expected) {
      expect(notice, pkg.name).toContain(`## ${pkg.name} ${pkg.version} (${pkg.license})`)
      expect(notice, pkg.name).toContain(pkg.text)
    }
    const headings = sections(notice).map((section) => section.heading)
    expect(headings).toEqual(expect.arrayContaining(["Upstream PsychoEngine attributions", "Package assets", "Bundled packages"]))
  })

  test("NOTICE includes the upstream licenses/README.md attributions and no upstream payloads are shipped", () => {
    const notice = readFileSync(join(root, "NOTICE"), "utf8")
    for (const phrase of [
      "Copyright (c) 2026 John Osman-Short",
      "MIT license covers the original engine, SDK, tools, templates and first-party plugins",
      "Your own game code, independent plugins and imported assets keep their own terms",
      "licenses/NOTICE.md",
      "THIRD-PARTY-NOTICES.txt",
      "sources/symphonia/NOTICE.txt",
      "Node.js, Playwright Core and Chromium are provisioned separately",
      "Playwright Core `1.62.1` ships under Apache-2.0",
    ]) {
      expect(notice, phrase).toContain(phrase)
    }
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as { readonly files?: readonly string[] }
    expect(pkg.files).toContain("NOTICE")
    expect(existsSync(join(root, "manifest", "psychoengine.json"))).toBe(true)
    expect(existsSync(join(root, "assets", "icon.svg"))).toBe(true)
  })
})
