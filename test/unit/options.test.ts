import { describe, expect, test } from "vitest"
import { parseOptions } from "../../src/options.js"

describe("parseOptions", () => {
  test("uses safe defaults when omitted", () => {
    expect(parseOptions(undefined)).toEqual({
      ok: true,
      options: {
        verifyBinary: true,
        noOutputSchema: false,
        allowUntestedHost: false,
        access: "all",
      },
    })
    expect(parseOptions(null)).toEqual(parseOptions(undefined))
  })

  test("accepts every supported option and trims paths", () => {
    const res = parseOptions({
      path: " /usr/local/bin/pe ",
      verifyBinary: false,
      installDir: " /cache/pe ",
      stateDir: " /state/pe ",
      browserCacheDir: " /browser/pe ",
      projectRoot: " /work/game ",
      session: "s_abc.def-1",
      tools: "scene,project,schema",
      noOutputSchema: true,
      allowUntestedHost: true,
      access: "read-only",
    })
    expect(res).toEqual({
      ok: true,
      options: {
        path: "/usr/local/bin/pe",
        verifyBinary: false,
        installDir: "/cache/pe",
        stateDir: "/state/pe",
        browserCacheDir: "/browser/pe",
        projectRoot: "/work/game",
        session: "s_abc.def-1",
        tools: "scene,project,schema",
        noOutputSchema: true,
        allowUntestedHost: true,
        access: "read-only",
      },
    })
  })

  test("rejects unknown keys, bad types, bad session names, bad tools and bad access", () => {
    expect(parseOptions({ nope: 1 })).toMatchObject({ ok: false })
    expect(parseOptions([])).toMatchObject({ ok: false })
    expect(parseOptions({ session: "-bad" }).ok).toBe(false)
    expect(parseOptions({ session: "bad name" }).ok).toBe(false)
    expect(parseOptions({ tools: "scene, project" }).ok).toBe(false)
    expect(parseOptions({ tools: "" }).ok).toBe(false)
    expect(parseOptions({ tools: "scene;project" }).ok).toBe(false)
    expect(parseOptions({ access: "admin" }).ok).toBe(false)
    expect(parseOptions({ verifyBinary: "yes" }).ok).toBe(false)
    expect(parseOptions({ noOutputSchema: 1 }).ok).toBe(false)
    expect(parseOptions({ allowUntestedHost: "false" }).ok).toBe(false)
    expect(parseOptions({ installDir: "   " }).ok).toBe(false)
    expect(parseOptions({ path: "" }).ok).toBe(false)
  })

  test("a failure reads OPTIONS_INVALID with a next step", () => {
    const res = parseOptions({ access: "root" })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.problem).toMatch(/^OPTIONS_INVALID: /)
      expect(res.problem).toContain("Next step: ")
    }
  })
})
