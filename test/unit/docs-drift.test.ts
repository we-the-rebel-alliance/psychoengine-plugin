import { existsSync, readFileSync, readdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const root = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const read = (path: string): string => readFileSync(join(root, path), "utf8")

function pages(): string[] {
  const docs = readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .map((path) => `docs/${path}`)
  return ["README.md", "AGENTS.md", "CONTRIBUTING.md", ...docs]
}

interface Manifest {
  readonly version?: string
  readonly devDependencies?: Record<string, string>
  readonly capabilities?: { readonly plugin?: { readonly host?: { readonly opencode?: string; readonly tested?: readonly string[] } } }
}

const manifest = JSON.parse(read("package.json")) as Manifest

describe("docs drift", () => {
  test("every page names the exact supported OpenCode release and keeps tested empty", () => {
    const host = manifest.capabilities?.plugin?.host
    expect(host).toEqual({ opencode: "2.6.7", tested: [] })
    for (const name of ["@opencode/client", "@opencode/plugin", "@opencode/sdk"]) {
      expect(String(manifest.devDependencies?.[name]), name).toBe("2.6.7")
    }
    const shapes = [/tested on `?(\d+\.\d+\.\d+)`?/g, /@opencode\/(?:client|plugin|sdk)`? (\d+\.\d+\.\d+)/g, /(?:installs?|real) OpenCode `?(\d+\.\d+\.\d+)`?/g, /OpenCode `?(\d+\.\d+\.\d+)`?/g]
    for (const page of pages()) {
      const text = read(page)
      for (const shape of shapes) {
        for (const match of text.matchAll(shape)) {
          expect(match[1], `${page} names OpenCode ${match[1]}`).toBe("2.6.7")
        }
      }
      expect(text, `${page} keeps the old host range`).not.toContain(">=2.5.1 <2.7.0")
      expect(text, `${page} keeps the old host pin`).not.toContain("2.6.4")
    }
  })

  test("every page names the contract release and commit the lockfile resolves", () => {
    const lock = JSON.parse(read("package-lock.json")) as {
      readonly packages?: Record<string, { readonly version?: string; readonly resolved?: string }>
    }
    const contract = lock.packages?.["node_modules/@we-the-rebel-alliance/plugin-contract"]
    expect(contract?.version).toBe("0.0.0-beta.6")
    expect(contract?.resolved).toBeDefined()
    const commit = /#([0-9a-f]{40})$/.exec(contract?.resolved ?? "")?.[1]
    expect(commit).toBeDefined()
    expect(String(manifest.devDependencies?.["@we-the-rebel-alliance/plugin-contract"])).toMatch(/#v0\.0\.0-beta\.6$/)
    for (const page of pages()) {
      const text = read(page)
      for (const match of text.matchAll(/plugin-contract`?\s+`?v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/g)) {
        expect(match[1], page).toBe(contract?.version)
      }
      for (const match of text.matchAll(/`([0-9a-f]{40})`/g)) {
        expect(match[1], page).toBe(commit)
      }
    }
  })

  test("release docs show a version placeholder, links resolve, and the nav names every docs page", () => {
    expect(read("docs/development/release.md")).toMatch(/plugin-kit release <version>/)
    expect(read("docs/development/release.md")).not.toMatch(/plugin-kit release \d+\.\d+\.\d+/)
    for (const file of pages()) {
      const text = read(file)
        .replace(/```[\s\S]*?```/g, "")
        .replace(/<!--[\s\S]*?-->/g, "")
        .replace(/`[^`\n]*`/g, "")
      for (const match of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        const link = match[1] ?? ""
        if (/^(?:https?:|mailto:|#)/.test(link)) continue
        const path = link.split("#")[0] ?? ""
        if (path === "") continue
        expect(existsSync(join(dirname(join(root, file)), path)), `${file} links to ${link}`).toBe(true)
      }
    }
    const nav = [...read("mkdocs.yml").matchAll(/:\s*([\w./-]+\.md)\s*$/gm)].map((match) => match[1] ?? "")
    expect(nav.length).toBeGreaterThan(0)
    const navved = new Set(nav)
    const unnavved = readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".md"))
      .filter((path) => !/^fonts\/.+\/ATTRIBUTION\.md$/.test(path))
      .filter((path) => !navved.has(path))
    expect(unnavved).toEqual([])
    for (const page of navved) expect(existsSync(join(root, "docs", page)), page).toBe(true)
  })

  test("every suite under test/ is named on the testing page and in AGENTS.md", () => {
    const suites = readdirSync(join(root, "test"), { recursive: true, encoding: "utf8" })
      .filter((path) => path.endsWith(".test.ts"))
      .map((path) => `test/${path}`)
    expect(suites.length).toBeGreaterThan(0)
    for (const page of ["docs/development/testing.md", "AGENTS.md"]) {
      const text = read(page)
      for (const suite of suites) expect(text.includes(suite), `${page} does not name ${suite}`).toBe(true)
    }
  })

  test("the errors page says what the generated errors table says", () => {
    const generated = /<!-- generated:errors -->([\s\S]*?)<!-- \/generated:errors -->/.exec(read("README.md"))?.[1] ?? ""
    const rows = (block: string): Map<string, string> =>
      new Map([...block.matchAll(/^\| `([A-Z_]+)` \| (.+?) \|$/gm)].map((match) => [match[1] ?? "", match[2] ?? ""]))
    const table = rows(generated)
    expect(table.size).toBeGreaterThanOrEqual(29)
    const page = rows(read("docs/reference/errors.md"))
    for (const [code, meaning] of table) {
      expect(page.get(code), code).toBe(meaning)
    }
    expect(page.size).toBe(table.size)
  })
})
