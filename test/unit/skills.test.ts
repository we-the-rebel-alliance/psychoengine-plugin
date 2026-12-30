import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { manifest } from "../../src/manifest.js"
import { readSkills, registerSkills } from "../../src/skills.js"

const root = fileURLToPath(new URL("../../", import.meta.url))

describe("skills", () => {
  test("reads skills/psychoengine/SKILL.md within T0 budgets with the neighbour rule and confirmation guidance", () => {
    const skills = readSkills()
    expect(skills.map((s) => s.id)).toEqual(["psychoengine"])
    expect(skills[0]!.description.length).toBeLessThanOrEqual(300)
    expect(skills[0]!.description).toContain("Not for Blender .blend DCC, Cycles rendering, or offline physics/fluid bakes: use baku")
    expect(skills[0]!.content).toContain("psychoengine_call")
    expect(skills[0]!.content).toContain("psychoengine_script_run")
    expect(skills[0]!.content).toContain("account-free")
    expect(skills[0]!.content).toContain("every mutating tool asks")
    expect(skills[0]!.content).toContain("not retried automatically")
    expect(skills[0]!.content).toContain("until reviewed")
    for (const reference of ["preview.md", "directing.md", "diagnostics.md"]) {
      expect(existsSync(join(root, "skills", "psychoengine", "references", reference)), reference).toBe(true)
    }
    const preview = readFileSync(join(root, "skills", "psychoengine", "references", "preview.md"), "utf8")
    const directing = readFileSync(join(root, "skills", "psychoengine", "references", "directing.md"), "utf8")
    expect(preview).toContain("ask for confirmation")
    expect(readFileSync(join(root, "skills", "psychoengine", "references", "diagnostics.md"), "utf8")).toContain("ask for confirmation")
    expect(skills[0]!.content).toContain("fab.acquire")
    expect(skills[0]!.content).toContain("follows the access level")
    expect(skills[0]!.content).toContain("`fab.credits` is a read-only credit lookup")
    expect(skills[0]!.content).toContain("never runs `fab.accept`")
    for (const text of [preview, directing]) {
      expect(text).toContain("psychoengine_job_status")
      expect(text).toContain('operation `"job.status"`')
      expect(text).toContain("psychoengine_job_wait")
    }
    expect(directing).toContain("ctx.input.job")
  })

  test("every psychoengine_ tool named in skills resolves to a concrete manifest row", () => {
    const concrete = new Set(Object.keys(manifest.methods).filter((name) => name.startsWith("mcp:") && name !== "mcp:*").map((name) => name.slice(4)))
    concrete.add("status")
    concrete.add("report")
    for (const name of ["SKILL.md", "references/preview.md", "references/directing.md", "references/diagnostics.md"]) {
      const text = readFileSync(join(root, "skills", "psychoengine", name), "utf8")
      for (const match of text.matchAll(/psychoengine_([a-z0-9_]+)/g)) {
        expect(concrete.has(match[1]!), `${name}: psychoengine_${match[1]}`).toBe(true)
      }
    }
  })

  test("registers the skill and returns a disposer", async () => {
    const added: string[] = []
    let disposed = false
    await registerSkills(
      {
        skill: {
          transform: async (fn: (editor: { add(s: { id: string }): void }) => void) => {
            fn({ add: (s) => added.push(s.id) })
            return {
              dispose: async () => {
                disposed = true
              },
            }
          },
        },
      } as never,
      readSkills(),
    )
    expect(added).toEqual(["psychoengine"])
    expect(disposed).toBe(false)
  })
})
