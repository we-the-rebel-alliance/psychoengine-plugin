import { existsSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"
import { readSkills, registerSkills } from "../../src/skills.js"

const root = fileURLToPath(new URL("../../", import.meta.url))

describe("skills", () => {
  test("reads skills/psychoengine/SKILL.md within T0 budgets with the neighbour rule", () => {
    const skills = readSkills()
    expect(skills.map((s) => s.id)).toEqual(["psychoengine"])
    expect(skills[0]!.description.length).toBeLessThanOrEqual(300)
    expect(skills[0]!.description).toContain("Not for Blender .blend DCC, Cycles rendering, or offline physics/fluid bakes: use baku")
    expect(skills[0]!.content).toContain("psychoengine_call")
    expect(skills[0]!.content).toContain("psychoengine_script_run")
    for (const reference of ["preview.md", "directing.md", "diagnostics.md"]) {
      expect(existsSync(join(root, "skills", "psychoengine", "references", reference)), reference).toBe(true)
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
