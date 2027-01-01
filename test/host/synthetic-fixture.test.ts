/**
 * Model-free packed host proof for the programmatic PsychoEngine synthetic fixture boundary.
 *
 * The candidate tarball's dist/index.js is compared byte for byte and by SHA-256 with the checkout and installed
 * package before the embedded OpenCode 2.6.7 host loads it. The real plugin callbacks, host MCP doors and permission
 * gate are exercised against the deterministic fake-pe synthetic transport and the shared independent route model:
 * positive stateful and path effects, complete state and tree deltas, replay with a recorded attempt and no second
 * effect, permission decline and approved once, restricted-route refusal, and negative controls for wrong session,
 * keyless, unknown, conflict and escaped calls. The pinned v0.8.3 conformance worker is not run and no live provider,
 * native binary or model is used.
 */
import "./isolate.js"
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { evaluate } from "@we-the-rebel-alliance/plugin-contract/access"
import {
  expectedPathTree,
  expectedStateAfter,
  fakePe,
  jsonLines,
  rawState,
  repo,
  syntheticState,
  treeState,
} from "../support/route-model.js"
import { startHost } from "./harness.js"

const work = realpathSync(mkdtempSync(join(repo, "test", ".synthetic-fixture-host-")))
const sourceVersion = (JSON.parse(readFileSync(join(repo, "package.json"), "utf8")) as { version: string }).version
let packageDir = ""
let packedEntry: Buffer
let sourceEntry: Buffer

const OPEN = [
  { action: "*", resource: "*", effect: "allow" as const },
]
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex")
}

function rpc(host: Awaited<ReturnType<typeof startHost>>, sessionID: string, method: string, args: Record<string, unknown>) {
  return (async () => {
    try {
      const answer = (await host.client.rpc.call({
        rpcID: "psychoengine",
        method,
        input: { sessionID, input: args as never },
        location: host.location,
      })) as { output?: unknown } | undefined
      return { ok: true as const, output: answer?.output }
    } catch (cause) {
      const error = cause as { type?: string; code?: string; message?: string; data?: { code?: string; message?: string } }
      const message = [error.message, error.data?.message].filter((part): part is string => typeof part === "string").join(" ")
      const code =
        error.data?.code ??
        error.code ??
        /(?:^|\s)([A-Z][A-Z0-9_]+):/.exec(message)?.[1] ??
        error.type ??
        "UNAVAILABLE"
      return { ok: false as const, code, message }
    }
  })()
}

async function toolInvoker(host: Awaited<ReturnType<typeof startHost>>, sessionID: string) {
  const listed = new Map((await host.probe().tool.list()).map((tool) => [tool.id, tool]))
  const context = {
    sessionID,
    agent: "build",
    messageID: sessionID,
    id: sessionID,
    progress: async () => undefined,
    signal: new AbortController().signal,
    tool: {
      call: async () => {
        throw new Error("unexpected nested tool call")
      },
    },
  }
  return async (id: string, input: Record<string, unknown>) => {
    const tool = listed.get(id)
    expect(tool, id).toBeDefined()
    try {
      const result = (await tool!.execute(input, context as never)) as { output?: unknown; content?: { text?: string }[] }
      return { ok: true as const, output: result?.output }
    } catch (error) {
      const strings: string[] = []
      const seen = new Set<object>()
      const visit = (value: unknown, depth: number): void => {
        if (depth > 4 || value === null || value === undefined) return
        if (typeof value === "string") {
          if (value !== "") strings.push(value)
          return
        }
        if (typeof value !== "object") return
        if (seen.has(value)) return
        seen.add(value)
        if (value instanceof Error) {
          if (value.name !== "" && value.name !== "Error") strings.push(value.name)
          if (value.message !== "") strings.push(value.message)
          const record = value as unknown as Record<string, unknown>
          for (const key of ["cause", "error", "data", "metadata", "failure", "_tag", "code", "type", "reason"]) {
            if (Object.hasOwn(record, key)) visit(record[key], depth + 1)
          }
          return
        }
        const record = value as Record<string, unknown>
        for (const [key, held] of Object.entries(record)) {
          if (typeof held === "string") {
            if (["message", "code", "type", "name", "_tag", "reason", "error"].includes(key) || strings.length === 0) {
              if (held !== "") strings.push(held)
            }
          } else {
            visit(held, depth + 1)
          }
        }
      }
      visit(error, 0)
      let code: string | undefined
      if (typeof error === "object" && error !== null) {
        const record = error as Record<string, unknown>
        const data = typeof record["data"] === "object" && record["data"] !== null ? (record["data"] as Record<string, unknown>) : undefined
        if (typeof data?.["code"] === "string") code = data["code"]
        else if (typeof record["code"] === "string") code = record["code"]
      }
      const message = [...new Set(strings)].join(" ") || String(error)
      return { ok: false as const, code, message }
    }
  }
}

function answerPermissions(
  host: Awaited<ReturnType<typeof startHost>>,
  sessionID: string,
  decision: "once" | "reject",
): { readonly replied: () => number; readonly stop: () => Promise<void> } {
  let replied = 0
  let done = false
  const seen = new Set<string>()
  const permissions = (host.client as unknown as {
    readonly permission?: {
      list(input: { readonly sessionID: string }): Promise<unknown>
      reply(input: { readonly sessionID: string; readonly requestID: string; readonly decision: string }): Promise<unknown>
    }
  }).permission
  const loop = (async () => {
    while (!done && permissions !== undefined) {
      let listed: unknown
      try {
        listed = await permissions.list({ sessionID })
      } catch {
        await sleep(5)
        continue
      }
      const rows = (Array.isArray(listed) ? listed : ((listed as { readonly data?: unknown[] } | undefined)?.data ?? [])) as readonly Record<string, unknown>[]
      for (const row of rows) {
        if (typeof row["id"] !== "string" || seen.has(row.id)) continue
        seen.add(row.id)
        replied += 1
        await permissions.reply({ sessionID, requestID: row.id, decision }).catch(() => undefined)
      }
      if (!done) await sleep(5)
    }
  })()
  return {
    replied: () => replied,
    stop: async () => {
      done = true
      await loop.catch(() => undefined)
    },
  }
}

async function assertNoModelStarted(host: Awaited<ReturnType<typeof startHost>>, sessionID: string): Promise<void> {
  const messages = await host.client.session.context({ sessionID })
  expect(messages.filter((message) => message.type === "assistant"), "no assistant/model turn started").toEqual([])
  const inbox = await host.client.session.inbox.list({ sessionID })
  expect(inbox, "no queued model prompt").toEqual([])
}

async function startPackedFixtureHost(stateDir: string, projectRoot: string, options: Record<string, unknown> = {}) {
  return startHost({
    packageDir,
    options: { tools: "*", session: "s_fake", stateDir, projectRoot, ...options },
    toolCount: 320,
  })
}

beforeAll(() => {
  chmodSync(fakePe, 0o755)
  chmodSync(join(repo, "bin", "mcp.mjs"), 0o755)
  if (!existsSync(join(repo, "dist", "index.js"))) execFileSync(process.execPath, [join(repo, "scripts", "build.mjs")], { cwd: repo })
  sourceEntry = readFileSync(join(repo, "dist", "index.js"))
  const out = execFileSync("npm", ["pack", "--ignore-scripts", "--pack-destination", work], { cwd: repo, encoding: "utf8" })
  const tarball = join(work, out.trim().split("\n").at(-1)!)
  packedEntry = execFileSync("tar", ["-xzOf", tarball, "package/dist/index.js"], { maxBuffer: 16 * 1024 * 1024 }) as Buffer
  const clean = join(work, "clean")
  mkdirSync(clean, { recursive: true })
  writeFileSync(join(clean, "package.json"), JSON.stringify({ name: "fixture-host", private: true, version: "0.0.0" }))
  execFileSync("npm", ["install", "--ignore-scripts", "--offline", "--no-audit", "--no-fund", "--no-package-lock", tarball], {
    cwd: clean,
    encoding: "utf8",
    timeout: 60_000,
  })
  packageDir = join(clean, "node_modules", "@we-the-rebel-alliance", "psychoengine-plugin")
})

afterAll(() => rmSync(work, { recursive: true, force: true }))

setDefaultTimeout(300_000)

describe("the packed PsychoEngine fixture boundary in OpenCode 2.6.7", () => {
  test("byte-checks the packed entry and proves packed plugin callbacks, effects, state deltas, replay and refusals", async () => {
    expect(Buffer.compare(packedEntry, sourceEntry), "packed dist/index.js equals checkout bytes").toBe(0)
    expect(sha256(packedEntry), "packed entry SHA-256").toBe(sha256(sourceEntry))
    const installedEntry = readFileSync(join(packageDir, "dist", "index.js"))
    expect(Buffer.compare(installedEntry, sourceEntry), "installed dist/index.js equals checkout bytes").toBe(0)
    expect((JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")) as { version: string }).version).toBe(sourceVersion)

    const directory = join(work, "routes")
    const stateDir = join(directory, "state")
    const projectRoot = join(directory, "project")
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(projectRoot, { recursive: true })
    const callsFile = join(stateDir, "fake-calls.jsonl")
    const effectsFile = join(stateDir, "fake-effects.jsonl")
    const host = await startPackedFixtureHost(stateDir, projectRoot)
    try {
      const allowSession = await host.client.sessions.create({ agent: "build", location: host.location, permissions: OPEN })
      await assertNoModelStarted(host, allowSession.id)
      const status = await rpc(host, allowSession.id, "status", {})
      expect(status.ok, status.ok ? "" : status.message).toBe(true)
      if (status.ok) expect(status.output).toMatchObject({ name: "psychoengine", version: sourceVersion, accounts: [] })
      const report = await rpc(host, allowSession.id, "report", {})
      expect(report.ok, report.ok ? "" : report.message).toBe(true)
      if (report.ok) expect(report.output).toMatchObject({ version: sourceVersion, state: "connected", tools: 320 })
      expect(jsonLines(callsFile)).toEqual([])
      expect(jsonLines(effectsFile)).toEqual([])
      expect(rawState(stateDir)).toBeNull()

      const invalidStatus = await rpc(host, allowSession.id, "status", { unexpected: true })
      expect(invalidStatus.ok).toBe(false)
      expect(jsonLines(callsFile)).toEqual([])
      expect(jsonLines(effectsFile)).toEqual([])
      expect(rawState(stateDir)).toBeNull()
      expect(treeState(projectRoot)).toEqual({})

      const invoke = await toolInvoker(host, allowSession.id)

      const beforeReadCalls = jsonLines(callsFile).length
      const read = await invoke("psychoengine_call", { name: "scene.query", session: "s_fake", args: {} })
      expect(read.ok, read.ok ? "" : read.message).toBe(true)
      if (read.ok) expect((read.output as Record<string, unknown>).structuredContent ?? read.output).toMatchObject({ total: 1, revision: "r_0" })
      const readCalls = jsonLines(callsFile).slice(beforeReadCalls)
      expect(readCalls).toHaveLength(1)
      expect(readCalls[0]).toMatchObject({ tool: "call", operation: "scene.query", isError: false })
      expect(jsonLines(effectsFile)).toHaveLength(0)
      expect(rawState(stateDir)).toBeNull()

      const beforeWriteState = syntheticState(stateDir)
      const beforeWriteCalls = jsonLines(callsFile).length
      const writeArgs = { name: "scene.patch", session: "s_fake", args: { ops: [], requestKey: "host-call-patch" } }
      const write = await invoke("psychoengine_call", writeArgs)
      expect(write.ok, write.ok ? "" : write.message).toBe(true)
      const writeOutput = write.ok ? ((write.output as Record<string, unknown>).structuredContent ?? write.output) : undefined
      const expectedAfterWrite = expectedStateAfter(beforeWriteState, "scene.patch")
      if (write.ok) {
        expect(writeOutput).toMatchObject({ ok: true, operation: "scene.patch", requestKey: "host-call-patch", revision: "r_1" })
      }
      expect(jsonLines(callsFile).length, "one dispatcher transport attempt").toBe(beforeWriteCalls + 1)
      expect(jsonLines(effectsFile)).toHaveLength(1)
      expect(jsonLines(effectsFile)[0]).toMatchObject({ tool: "call", operation: "scene.patch", requestKey: "host-call-patch" })
      expect(syntheticState(stateDir), "complete state delta").toEqual(expectedAfterWrite)
      expect(treeState(projectRoot)).toEqual({})

      const replayCalls = jsonLines(callsFile).length
      const replayEffects = jsonLines(effectsFile).length
      const replayState = rawState(stateDir)
      const replay = await invoke("psychoengine_call", writeArgs)
      expect(replay.ok, "replay responded").toBe(true)
      if (replay.ok && write.ok) expect(replay.output).toEqual(write.output)
      expect(jsonLines(callsFile).length, "replay records one provider transport attempt").toBe(replayCalls + 1)
      expect(jsonLines(effectsFile).length, "replay applies no second effect").toBe(replayEffects)
      expect(rawState(stateDir), "replay leaves state unchanged").toBe(replayState)

      const conflictCalls = jsonLines(callsFile).length
      const conflict = await invoke("psychoengine_call", {
        name: "scene.patch",
        session: "s_fake",
        args: { ops: [{ op: "changed" }], requestKey: "host-call-patch" },
      })
      expect(conflict.ok, "conflicting key refused").toBe(false)
      if (!conflict.ok) expect(conflict.message).toMatch(/request_key_conflict/)
      expect(jsonLines(callsFile).length).toBe(conflictCalls + 1)
      expect(jsonLines(effectsFile).length).toBe(replayEffects)
      expect(rawState(stateDir)).toBe(replayState)

      const unknownCalls = jsonLines(callsFile).length
      const unknown = await invoke("psychoengine_call", { name: "unknown.operation", session: "s_fake", args: {} })
      expect(unknown.ok, "unknown operation refused").toBe(false)
      if (!unknown.ok) expect(unknown.message).toMatch(/unknown_operation/)
      expect(jsonLines(callsFile).length).toBe(unknownCalls + 1)
      expect(jsonLines(effectsFile).length).toBe(replayEffects)
      expect(rawState(stateDir)).toBe(replayState)

      const keyless = await invoke("psychoengine_call", { name: "scene.patch", session: "s_fake", args: { ops: [] } })
      expect(keyless.ok, "keyless write refused").toBe(false)
      if (!keyless.ok) expect(keyless.message).toMatch(/request_key_required/)
      expect(jsonLines(effectsFile).length).toBe(replayEffects)
      expect(rawState(stateDir)).toBe(replayState)

      const wrongSession = await invoke("psychoengine_scene_query", {})
      expect(wrongSession.ok, "wrong session refused").toBe(false)
      if (!wrongSession.ok) expect(wrongSession.message).toMatch(/different session/i)
      expect(jsonLines(effectsFile).length).toBe(replayEffects)
      expect(rawState(stateDir)).toBe(replayState)

      const beforeTree = treeState(projectRoot)
      const projectArgs = { session: "s_fake", requestKey: "host-project-create", path: "host-created" }
      const project = await invoke("psychoengine_project_create", projectArgs)
      expect(project.ok, project.ok ? "" : project.message).toBe(true)
      const projectOutput = project.ok ? ((project.output as Record<string, unknown>).structuredContent ?? project.output) : undefined
      const expectedProjectTarget = join(projectRoot, "host-created")
      if (project.ok) expect(projectOutput).toMatchObject({ ok: true, operation: "project.create", project: expectedProjectTarget })
      expect(jsonLines(effectsFile).at(-1)).toMatchObject({ tool: "project_create", operation: "project.create", path: expectedProjectTarget })
      expect(treeState(projectRoot), "complete path tree delta").toEqual(
        expectedPathTree(beforeTree, "project.create", projectRoot, expectedProjectTarget),
      )

      const beforeEscapeTree = treeState(projectRoot)
      const beforeEscapeEffects = jsonLines(effectsFile).length
      const beforeEscapeState = rawState(stateDir)
      const escaped = await invoke("psychoengine_project_create", { session: "s_fake", requestKey: "host-project-escape", path: "../escape" })
      expect(escaped.ok, "escaped path refused").toBe(false)
      if (!escaped.ok) expect(escaped.message).toMatch(/path_outside_root/)
      expect(treeState(projectRoot)).toEqual(beforeEscapeTree)
      expect(jsonLines(effectsFile).length).toBe(beforeEscapeEffects)
      expect(rawState(stateDir)).toBe(beforeEscapeState)
      expect(existsSync(join(directory, "escape"))).toBe(false)

      const beforeToolsetState = syntheticState(stateDir)
      const load = await invoke("psychoengine_toolset_load", { session: "s_fake", domains: ["scene"], requestKey: "host-toolset-load" })
      expect(load.ok, load.ok ? "" : load.message).toBe(true)
      const loadOutput = load.ok ? ((load.output as Record<string, unknown>).structuredContent ?? load.output) : undefined
      if (load.ok) expect(loadOutput).toMatchObject({ session: "s_fake", loaded: ["scene"], requestKey: "host-toolset-load", added: ["scene"] })
      const expectedAfterLoad = expectedStateAfter(beforeToolsetState, "toolset.load")
      expect(syntheticState(stateDir)).toEqual(expectedAfterLoad)
      expect(syntheticState(stateDir).toolset.grants).toEqual(["acquire", "commit", "execute", "native", "read", "stage"])
      expect(treeState(projectRoot)).toEqual({
        ...beforeEscapeTree,
        "dir:host-created": "",
      })
      const unload = await invoke("psychoengine_toolset_unload", { session: "s_fake", domains: ["scene"], requestKey: "host-toolset-unload" })
      expect(unload.ok, unload.ok ? "" : unload.message).toBe(true)
      expect(syntheticState(stateDir).toolset.loaded).toEqual([])
      expect(syntheticState(stateDir).toolset.grants).toEqual(["acquire", "commit", "execute", "native", "read", "stage"])
    } finally {
      await host.close()
    }
  })

  test("proves explicit permission decline, actual approval, replay and restricted refusal through the real host gate", async () => {
    const directory = join(work, "asks")
    const stateDir = join(directory, "state")
    const projectRoot = join(directory, "project")
    mkdirSync(stateDir, { recursive: true })
    mkdirSync(projectRoot, { recursive: true })
    const callsFile = join(stateDir, "fake-calls.jsonl")
    const effectsFile = join(stateDir, "fake-effects.jsonl")
    const host = await startPackedFixtureHost(stateDir, projectRoot)
    try {
      const reportAsk = await host.client.sessions.create({
        agent: "build",
        location: host.location,
        permissions: [...OPEN, { action: "psychoengine.report", resource: "*", effect: "ask" }],
      })
      const rejectReport = answerPermissions(host, reportAsk.id, "reject")
      let deniedReport: Awaited<ReturnType<typeof rpc>>
      try {
        deniedReport = await rpc(host, reportAsk.id, "report", {})
      } finally {
        await rejectReport.stop()
      }
      expect(deniedReport.ok, "declined report ask").toBe(false)
      if (!deniedReport.ok) expect(deniedReport.code).toBe("PERMISSION_DENIED")
      expect(rejectReport.replied(), "declined report prompt count").toBe(1)
      const approveReport = answerPermissions(host, reportAsk.id, "once")
      let approvedReport: Awaited<ReturnType<typeof rpc>>
      try {
        approvedReport = await rpc(host, reportAsk.id, "report", {})
      } finally {
        await approveReport.stop()
      }
      expect(approvedReport.ok, "approved report ask").toBe(true)
      expect(approveReport.replied(), "approved report prompt count").toBe(1)
      await assertNoModelStarted(host, reportAsk.id)

      const askRules = [
        ...OPEN,
        { action: "psychoengine_scene_patch", resource: "*", effect: "ask" as const },
        { action: "psychoengine_fab_import", resource: "*", effect: "deny" as const },
      ]
      const askSession = await host.client.sessions.create({ agent: "build", location: host.location, permissions: askRules })
      await assertNoModelStarted(host, askSession.id)
      const invoke = await toolInvoker(host, askSession.id)
      const args = { session: "s_fake", requestKey: "host-ask-patch" }

      const rejectPatch = answerPermissions(host, askSession.id, "reject")
      let deniedPatch: Awaited<ReturnType<typeof invoke>>
      try {
        deniedPatch = await invoke("psychoengine_scene_patch", args)
      } finally {
        await rejectPatch.stop()
      }
      expect(deniedPatch.ok, "declined mutation ask").toBe(false)
      if (!deniedPatch.ok) expect(deniedPatch.message).toMatch(/PERMISSION_DENIED|denied|permission/i)
      expect(rejectPatch.replied(), "declined mutation prompt count").toBe(1)
      expect(jsonLines(callsFile)).toEqual([])
      expect(jsonLines(effectsFile)).toEqual([])
      expect(rawState(stateDir)).toBeNull()
      expect(treeState(projectRoot)).toEqual({})

      const beforeApprovedPatch = structuredClone(syntheticState(stateDir))
      const approvePatch = answerPermissions(host, askSession.id, "once")
      let approvedPatch: Awaited<ReturnType<typeof invoke>>
      try {
        approvedPatch = await invoke("psychoengine_scene_patch", args)
      } finally {
        await approvePatch.stop()
      }
      expect(approvedPatch.ok, approvedPatch.ok ? "" : approvedPatch.message).toBe(true)
      expect(approvePatch.replied(), "approved mutation prompt count").toBe(1)
      expect(jsonLines(callsFile)).toHaveLength(1)
      expect(jsonLines(effectsFile)).toHaveLength(1)
      expect(syntheticState(stateDir)).toEqual(expectedStateAfter(beforeApprovedPatch, "scene.patch"))
      const afterFirst = structuredClone(syntheticState(stateDir))
      const firstCalls = jsonLines(callsFile).length
      const firstEffects = jsonLines(effectsFile).length

      const rejectReplay = answerPermissions(host, askSession.id, "reject")
      let deniedReplay: Awaited<ReturnType<typeof invoke>>
      try {
        deniedReplay = await invoke("psychoengine_scene_patch", args)
      } finally {
        await rejectReplay.stop()
      }
      expect(deniedReplay.ok, "rejected replay").toBe(false)
      expect(rejectReplay.replied()).toBe(1)
      expect(jsonLines(callsFile).length).toBe(firstCalls)
      expect(jsonLines(effectsFile).length).toBe(firstEffects)
      expect(syntheticState(stateDir)).toEqual(afterFirst)

      const approveReplay = answerPermissions(host, askSession.id, "once")
      let replay: Awaited<ReturnType<typeof invoke>>
      try {
        replay = await invoke("psychoengine_scene_patch", args)
      } finally {
        await approveReplay.stop()
      }
      expect(replay.ok, "approved replay").toBe(true)
      if (replay.ok && approvedPatch.ok) expect(replay.output).toEqual(approvedPatch.output)
      expect(approveReplay.replied()).toBe(1)
      expect(jsonLines(callsFile).length, "replay records one provider attempt").toBe(firstCalls + 1)
      expect(jsonLines(effectsFile).length, "replay applies no second effect").toBe(firstEffects)
      expect(syntheticState(stateDir)).toEqual(afterFirst)

      const beforeDeniedState = rawState(stateDir)
      const deniedRestricted = await invoke("psychoengine_fab_import", { session: "s_fake", requestKey: "host-fab-import" })
      expect(deniedRestricted.ok, "denied restricted route").toBe(false)
      if (!deniedRestricted.ok) expect(deniedRestricted.message).toMatch(/PERMISSION_DENIED|denied|permission/i)
      expect(jsonLines(effectsFile).length).toBe(firstEffects)
      expect(rawState(stateDir)).toBe(beforeDeniedState)
      await assertNoModelStarted(host, askSession.id)

      const agents = (await host.probe().agent.list()) as unknown as { readonly data: readonly { readonly permissions: unknown }[] }
      for (const agent of agents.data) {
        if (evaluate(agent.permissions as never, "*", "*") === "deny") continue
        expect(evaluate(agent.permissions as never, "psychoengine_scene_patch", "*")).toBe("allow")
        expect(evaluate(agent.permissions as never, "psychoengine_fab_import", "*")).toBe("allow")
      }
    } finally {
      await host.close()
    }
  })
})
