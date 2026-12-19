import { readFileSync, readdirSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, test } from "vitest"

const root = fileURLToPath(new URL("../../", import.meta.url))

const AMERICAN: readonly [RegExp, string][] = [
  [/organiz(?:e|es|ed|ing|ation|ations)/i, "organis"],
  [/behavio(?:r|rs|ral)/i, "behaviour"],
  [/color(?:s|ed|ing)?/i, "colour"],
  [/centers?/i, "centre"],
  [/favor(?:s|ed|ing|ite)?/i, "favour"],
  [/fulfill(?:s|ed|ing|ment)?/i, "fulfil"],
  [/enrollment/i, "enrolment"],
  [/modeling/i, "modelling"],
  [/traveled/i, "travelled"],
  [/canceled/i, "cancelled"],
  [/analy(?:ze|zes|zed|zing)/i, "analyse"],
  [/defense/i, "defence"],
  [/offense/i, "offence"],
  [/\bgray\b/i, "grey"],
  [/judgment/i, "judgement"],
  [/catalog(?:s|ed|ing)?/i, "catalogue"],
  [/\bdialog\b/i, "dialogue"],
  [/licenses?\b/i, "licence"],
  [/prioritiz(?:e|es|ed|ing|ation)/i, "prioritis"],
  [/customiz(?:e|es|ed|ing)/i, "customis"],
  [/recogniz(?:e|es|ed|ing)/i, "recognis"],
  [/summariz(?:e|es|ed|ing)/i, "summaris"],
  [/normaliz(?:e|es|ed|ing)/i, "normalis"],
  [/optimiz(?:e|es|ed|ing)/i, "optimis"],
  [/serializ(?:e|es|ed|ing)/i, "serialis"],
  [/authoriz(?:e|es|ed|ing)/i, "authoris"],
  [/minimiz(?:e|es|ed|ing)/i, "minimis"],
  [/maximiz(?:e|es|ed|ing)/i, "maximis"],
  [/utiliz(?:e|es|ed|ing)/i, "utilis"],
  [/initializ(?:e|es|ed|ing)/i, "initialis"],
  [/realiz(?:e|es|ed|ing)/i, "realis"],
]

function proseFiles(): string[] {
  const docs = readdirSync(join(root, "docs"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .map((path) => `docs/${path}`)
  const skills = readdirSync(join(root, "skills"), { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".md"))
    .map((path) => `skills/${path}`)
  return ["README.md", "AGENTS.md", "CONTRIBUTING.md", "CHANGELOG.md", ...docs, ...skills]
}

/** Prose with code fences, inline code, HTML comments, HTML tags and links removed, as repo-check reads it. */
function prose(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, "")
    .replace(/`[^`\n]*`/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\b[a-z0-9_.-]+\/[a-z0-9_./-]+/g, " ")
}

describe("house style", () => {
  test("prose uses British English, no contractions and no em or en dashes", () => {
    const problems: string[] = []
    for (const file of proseFiles()) {
      const raw = readFileSync(join(root, file), "utf8")
      if (raw.includes("\u2014")) problems.push(`${file}: em dash`)
      if (raw.includes("\u2013")) problems.push(`${file}: en dash`)
      const clean = prose(raw)
      const contraction = /\b\w+(?:n['\u2019]t|['\u2019](?:re|ve|ll|m|d))\b/.exec(clean)
      if (contraction) problems.push(`${file}: contraction ${contraction[0]}`)
      for (const [pattern, british] of AMERICAN) {
        const match = pattern.exec(clean)
        if (match && match[0] !== match[0].toUpperCase()) problems.push(`${file}: American spelling ${match[0]}, use ${british}`)
      }
    }
    expect(problems).toEqual([])
  })

  test("the plugin source never invokes fab.accept", () => {
    for (const file of readdirSync(join(root, "src"), { recursive: true, encoding: "utf8" }).filter((path) => path.endsWith(".ts"))) {
      const text = readFileSync(join(root, "src", file), "utf8")
      expect(text.includes("fab.accept"), file).toBe(false)
    }
  })
})
