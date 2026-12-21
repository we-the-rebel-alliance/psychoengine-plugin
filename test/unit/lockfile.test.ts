import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const root = fileURLToPath(new URL("../../", import.meta.url))
const read = (path: string) => readFileSync(join(root, path), "utf8")
const FLOOR = "7.1.0"

interface Package {
  readonly name?: unknown
  readonly version?: unknown
  readonly resolved?: unknown
  readonly dev?: unknown
}

interface Lockfile {
  readonly name?: string
  readonly packages?: Readonly<Record<string, Package>>
}

const lock = JSON.parse(read("package-lock.json")) as Lockfile
const pkg = JSON.parse(read("package.json")) as {
  readonly name: string
  readonly version: string
  readonly private: boolean
  readonly dependencies?: Record<string, string>
  readonly peerDependencies?: Record<string, string>
  readonly overrides?: Record<string, string>
  readonly scripts?: Record<string, string>
  readonly devDependencies?: Record<string, string>
  readonly capabilities: { readonly plugin: { readonly host: { readonly opencode: string; readonly tested: readonly string[] } } }
}

function below(version: string, floor: string): boolean {
  const parts = (value: string): number[] => (value.split("-")[0] ?? "").split(".").map((part) => Number.parseInt(part, 10) || 0)
  const left = parts(version)
  const right = parts(floor)
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index] ?? 0
    const b = right[index] ?? 0
    if (a !== b) return a < b
  }
  return false
}

describe("lockfile and dependency pins", () => {
  test("the lockfile resolves no cross-spawn below 7.1.0 and the manifest overrides it", () => {
    const found = Object.entries(lock.packages ?? {}).filter(([at, entry]) => at === "node_modules/cross-spawn" || at.endsWith("/node_modules/cross-spawn") || entry.name === "cross-spawn")
    expect(found.length).toBeGreaterThan(0)
    for (const [at, entry] of found) expect(below(String(entry.version), FLOOR), at).toBe(false)
    const override = pkg.overrides?.["cross-spawn"]
    expect(override).toBeDefined()
    expect(below((/(\d+\.\d+\.\d+)/.exec(override ?? "")?.[1] ?? "0.0.0"), FLOOR)).toBe(false)
  })

  test("the lockfile records no git+ssh and resolves plugin-contract over git+https to v0.0.0-beta", () => {
    const text = read("package-lock.json")
    expect(text).not.toMatch(/git\+ssh:/)
    const contract = lock.packages?.["node_modules/@we-the-rebel-alliance/plugin-contract"]
    expect(contract?.version).toBe("0.0.0-beta")
    expect(contract?.resolved).toMatch(/^git\+https:\/\/github\.com\/we-the-rebel-alliance\/plugin-contract\.git#[0-9a-f]{40}$/)
    expect(pkg.devDependencies?.["@we-the-rebel-alliance/plugin-contract"]).toBe("git+https://github.com/we-the-rebel-alliance/plugin-contract.git#v0.0.0-beta")
    expect(lock.name).toBe(pkg.name)
    expect(lock.packages?.[""]?.name).toBe(pkg.name)
    expect(lock.packages?.[""]?.version).toBe(pkg.version)
  })

  test("OpenCode packages are pinned at 2.6.4 and the host range is truthful", () => {
    for (const name of ["@opencode/client", "@opencode/plugin", "@opencode/sdk"]) {
      expect(pkg.devDependencies?.[name], name).toBe("2.6.4")
      expect(lock.packages?.[`node_modules/${name}`]?.version, name).toBe("2.6.4")
    }
    expect(pkg.capabilities.plugin.host).toEqual({ opencode: ">=2.5.1 <2.7.0", tested: ["2.6.4"] })
  })

  test("the package is private with no runtime dependencies or lifecycle scripts", () => {
    expect(pkg.name).toBe("@we-the-rebel-alliance/psychoengine-plugin")
    expect(pkg.private).toBe(true)
    expect(pkg.dependencies).toBeUndefined()
    expect(pkg.peerDependencies).toBeUndefined()
    expect(JSON.stringify(pkg.scripts)).not.toMatch(/preinstall|postinstall|prepare/)
  })
})
