import "./isolate.js"
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Plugin } from "@opencode/plugin"
import { parse } from "yaml"

const repo = fileURLToPath(new URL("../../", import.meta.url))
const bundle = join(repo, "dist", "index.js")
const fakePe = join(repo, "test", "fixtures", "fake-pe.mjs")
if (!existsSync(bundle)) execFileSync(process.execPath, [join(repo, "scripts", "build.mjs")], { cwd: repo, stdio: "ignore" })

const root = mkdtempSync(join(repo, "test", ".skills-host-"))
setDefaultTimeout(120_000)
afterAll(() => rmSync(root, { recursive: true, force: true }))

const shippedNames = (): string[] =>
  readdirSync(join(repo, "skills"), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort()

function frontmatter(text: string): { description: string; content: string } {
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(text.replace(/\r\n/g, "\n"))
  if (!match) throw new Error("missing frontmatter")
  const front = parse(match[1]!) as { description?: unknown }
  if (typeof front.description !== "string") throw new Error("missing description")
  return { description: front.description, content: match[2]!.trim() }
}

describe("skills in OpenCode 2.6.7", () => {
  test("shipped psychoengine skill registers with its description and content", async () => {
    const pkgDir = join(root, "pkg")
    mkdirSync(join(pkgDir, "dist"), { recursive: true })
    cpSync(bundle, join(pkgDir, "dist", "index.js"))
    cpSync(join(repo, "package.json"), join(pkgDir, "package.json"))
    cpSync(join(repo, "manifest"), join(pkgDir, "manifest"), { recursive: true })
    for (const s of shippedNames()) {
      const src = join(repo, "skills", s)
      const dst = join(pkgDir, "skills", s)
      mkdirSync(dirname(dst), { recursive: true })
      cpSync(src, dst, { recursive: true })
    }
    const projDir = join(root, "proj")
    mkdirSync(projDir, { recursive: true })
    writeFileSync(join(projDir, "opencode.json"), "{}")

    const { OpenCode } = await import("@opencode/sdk")
    const plugin = (await import(pathToFileURL(join(pkgDir, "dist", "index.js")).href)).default
    const offline = Plugin.define({
      id: plugin.id,
      setup: (ctx) => plugin.setup({ ...ctx, options: { path: fakePe, verifyBinary: false } } as never),
    })
    const host = await OpenCode.create({
      app: { name: "opencode", version: "2.6.7" },
      plugins: [offline],
      database: { path: join(root, "opencode.db") },
      models: { fetch: false },
      fs: { filewatcher: false },
      config: { directory: projDir },
      log: { level: "error", emit: () => undefined },
    })
    try {
      const session = await host.sessions.create({ location: { directory: projDir }, agent: "build" })
      await host.sessions.prompt({ sessionID: session.id, text: "load psychoengine", delivery: "queue" }).catch(() => undefined)
      const until = Date.now() + 20_000
      while (Date.now() < until) {
        const list = (await host.plugin.list({ location: { directory: projDir } })) as { data: { id?: string; state?: { status?: string } }[] }
        if (list.data.some((p) => p.id === "psychoengine" && p.state?.status === "active")) break
        await new Promise((r) => setTimeout(r, 100))
      }
      const skills = ((await host.skill.list({ location: { directory: projDir } })) as { data: { id: string; name: string; description?: string; content: string }[] }).data
      const found = skills.find((s) => s.id === "psychoengine")
      expect(found).toBeDefined()
      const parsed = frontmatter(readFileSync(join(pkgDir, "skills", "psychoengine", "SKILL.md"), "utf8"))
      expect(found!.description).toBe(parsed.description)
      expect(found!.content).toBe(parsed.content)
    } finally {
      await host.close()
    }
  })
})
