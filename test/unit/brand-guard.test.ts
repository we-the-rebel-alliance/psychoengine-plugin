import { spawnSync } from "node:child_process"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const root = fileURLToPath(new URL("../../", import.meta.url))

describe("brand guard", () => {
  test("finds zero forbidden brand names across the repository", () => {
    const result = spawnSync(process.execPath, [join(root, "scripts", "brand-guard.mjs")], { cwd: root, encoding: "utf8" })
    expect(result.stderr).toBe("")
    expect(result.status).toBe(0)
    expect(result.stdout).toContain("brand-guard: no product name in the runtime files")
  })

  test("self-test catches planted names, stale allowlists and false positives", () => {
    const result = spawnSync(process.execPath, [join(root, "scripts", "brand-guard.mjs"), "--self-test"], { cwd: root, encoding: "utf8" })
    expect(result.status).toBe(0)
    expect(result.stderr).toBe("")
  })
})
