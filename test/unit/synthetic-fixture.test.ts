// The programmatic PsychoEngine synthetic fixture: trusted factory identity, exact independent inputs, effects and
// complete state transitions for every safe stateful route and the call dispatcher, strict rejection of malformed or
// undeclared requests, no-account and session routing, replay attempt accounting, restricted-route refusal without fake
// provider success, and negative controls for missing, double, wrong and tampered results. The pinned v0.8.3 generic
// worker is not run here.
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { describe, expect, test } from "vitest"
import {
  isTrustedSyntheticFixture,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
  syntheticProviderFixture,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.js"
import {
  CALL_TOOL_ARGUMENTS,
  createFixtureState,
  expectedEffectTarget,
  expectedFixtureStateAfter,
  expectations,
  methods,
  pathOperations,
  positiveArgs,
  repo,
  restrictedOperations,
  toolsetOperations,
  type FixtureState,
} from "../support/route-model.js"
import { effectProblems, sameJson, stateProblems } from "../support/synthetic-effects.js"
import {
  callPsychoengineMcp,
  createFixture,
  PSYCHOENGINE_EXPECTED_EFFECTS,
  PSYCHOENGINE_FIXTURE_INPUTS,
  PSYCHOENGINE_MCP_TOOLS,
  PSYCHOENGINE_RAW_TOOL_ARGUMENTS,
  PSYCHOENGINE_FIXTURE_SESSION,
  psychoengineAnswerAsk,
  psychoengineSyntheticFixture,
  type PsychoengineAdapterObservation,
  type PsychoengineMcpStatus,
} from "../conformance/synthetic-fixture.js"

const SESSION = PSYCHOENGINE_FIXTURE_SESSION

interface AttemptResult {
  readonly ok: boolean
  readonly result?: unknown
  readonly error?: string | undefined
  readonly effects: Parameters<SyntheticProviderContext["recordEffect"]>[0][]
  readonly attempts: number
  readonly observations: PsychoengineAdapterObservation[]
  readonly state: FixtureState
}

const statefulMethods = methods.filter(
  ([method, expectation]) => method.startsWith("mcp:") && expectation.kind === "operation" && expectation.boundary === "stateful-invalid-denied",
)
const readMethods = methods.filter(([method, expectation]) => method.startsWith("mcp:") && expectation.kind === "operation" && expectation.class === "read")
const restrictedReadMethods = readMethods.filter(([, expectation]) => expectation.boundary === "restricted-invalid")
const safeReadMethods = readMethods.filter(([, expectation]) => expectation.boundary === "positive-invalid")
const restrictedMutationMethods = methods.filter(
  ([method, expectation]) => method.startsWith("mcp:") && expectation.kind === "operation" && expectation.boundary === "restricted-denied",
)
const mutatingTools = Object.entries(manifest.methods)
  .filter(([method, item]) => method.startsWith("mcp:") && item.class !== "read")
  .map(([method]) => method.slice("mcp:".length))
  .sort()

async function attemptAdapter(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  options: {
    readonly state?: unknown
    readonly account?: string | undefined
    readonly contextAccount?: string | undefined
    readonly server?: string
    readonly recordEffect?: SyntheticProviderContext["recordEffect"]
  } = {},
): Promise<AttemptResult> {
  const state = (options.state ?? createFixtureState()) as FixtureState
  const effects: Parameters<SyntheticProviderContext["recordEffect"]>[0][] = []
  const observations: PsychoengineAdapterObservation[] = []
  const original = structuredClone(args)
  let attempts = 0
  const context = {
    state: state as unknown as Record<string, unknown>,
    ...(options.contextAccount === undefined ? {} : { account: options.contextAccount }),
    credentials: {},
    recordEffect: (effect: Parameters<SyntheticProviderContext["recordEffect"]>[0]) => {
      effects.push(effect)
      options.recordEffect?.(effect)
    },
  } as SyntheticProviderContext
  try {
    const result = await callPsychoengineMcp(
      {
        server: options.server ?? "psychoengine",
        ...(options.account === undefined ? {} : { account: options.account }),
        tool,
        arguments: args as Record<string, unknown>,
      },
      context,
      (observation) => {
        attempts += 1
        observations.push(observation)
      },
    )
    expect(args, `${tool} caller arguments preserved`).toEqual(original)
    expect(attempts, `${tool} counted attempts equal observations`).toBe(observations.length)
    return { ok: true, result, effects, attempts, observations, state }
  } catch (error) {
    expect(args, `${tool} caller arguments preserved`).toEqual(original)
    expect(attempts, `${tool} counted attempts equal observations`).toBe(observations.length)
    return { ok: false, error: error instanceof Error ? error.message : String(error), effects, attempts, observations, state }
  }
}

const operationOf = (method: string): string => expectations.methods[method]!.operation!

describe("the programmatic PsychoEngine syntheticProviderFixture", () => {
  test("is trusted, account-free, complete for every simulated mutation and exposes injectable factory identity", async () => {
    expect(isTrustedSyntheticFixture(psychoengineSyntheticFixture)).toBe(true)
    expect(isTrustedSyntheticFixture({ ...psychoengineSyntheticFixture })).toBe(false)
    expect(psychoengineSyntheticFixture.plugin).toBe(manifest.plugin.name)
    expect(psychoengineSyntheticFixture.accounts).toEqual([])
    expect(manifest.accounts).toBeUndefined()
    expect(manifest.actions).toEqual([])
    expect(manifest.sources).toEqual([])
    expect(Object.keys(PSYCHOENGINE_FIXTURE_INPUTS).sort()).toEqual(["report", "status"])

    expect(statefulMethods).toHaveLength(104)
    expect(restrictedMutationMethods).toHaveLength(37)
    expect(restrictedReadMethods).toHaveLength(22)
    expect(safeReadMethods).toHaveLength(154)
    expect(PSYCHOENGINE_MCP_TOOLS).toHaveLength(318)
    expect(PSYCHOENGINE_MCP_TOOLS.map((tool) => tool.name).sort()).toEqual(
      Object.keys(manifest.methods)
        .filter((method) => method.startsWith("mcp:"))
        .map((method) => method.slice("mcp:".length))
        .sort(),
    )
    expect(PSYCHOENGINE_MCP_TOOLS.filter((tool) => tool.mutating === true).map((tool) => tool.name).sort()).toEqual(mutatingTools)
    expect(mutatingTools).toHaveLength(142)

    const expectedKeys = Object.keys(PSYCHOENGINE_EXPECTED_EFFECTS).sort()
    expect(expectedKeys).toEqual([...statefulMethods.map(([method]) => method), "mcp:call"].sort())
    expect(expectedKeys).toHaveLength(105)
    for (const [method, expectation] of statefulMethods) {
      const expected = PSYCHOENGINE_EXPECTED_EFFECTS[method]
      expect(expected, method).toBeDefined()
      expect(expected?.operation).toBe(expectation.operation)
      expect(expected?.account).toBe("default")
      expect(expected?.target).not.toBe("")
      expect(expected?.state.path).toEqual([])
      expect(sameJson(expected?.state.before, expected?.state.after), `${method} real transition`).toBe(false)
      const after = expectedFixtureStateAfter(createFixtureState(), expectation.operation!, PSYCHOENGINE_RAW_TOOL_ARGUMENTS[method.slice(4)]!)
      expect(expected?.state.after, method).toEqual(after)
      expect(PSYCHOENGINE_RAW_TOOL_ARGUMENTS[method.slice(4)], method).toBeDefined()
    }
    for (const [method] of restrictedMutationMethods) {
      expect(PSYCHOENGINE_EXPECTED_EFFECTS[method], `${method} must not fake provider success`).toBeUndefined()
      expect(PSYCHOENGINE_MCP_TOOLS.find((tool) => tool.name === method.slice(4))?.mutating, method).toBe(true)
      expect(PSYCHOENGINE_RAW_TOOL_ARGUMENTS[method.slice(4)], method).toBeDefined()
    }
    expect(PSYCHOENGINE_EXPECTED_EFFECTS["mcp:call"]?.operation).toBe(CALL_TOOL_ARGUMENTS.name)
    expect(PSYCHOENGINE_EXPECTED_EFFECTS["mcp:call"]?.account).toBe("default")
    expect(PSYCHOENGINE_MCP_TOOLS.find((tool) => tool.name === "call")).toEqual({
      name: "call",
      mutating: true,
      arguments: CALL_TOOL_ARGUMENTS,
    })
    for (const tool of PSYCHOENGINE_MCP_TOOLS) {
      expect(PSYCHOENGINE_RAW_TOOL_ARGUMENTS[tool.name], tool.name).toBeDefined()
      expect(sameJson(PSYCHOENGINE_RAW_TOOL_ARGUMENTS[tool.name], tool.arguments), tool.name).toBe(true)
    }
    expect(psychoengineAnswerAsk({ action: "psychoengine.report", resources: ["*"], probe: "refusal" })).toBe("deny")
    for (const probe of ["normal", "approval", "repeat", "uncertain"] as const) {
      expect(psychoengineAnswerAsk({ action: "psychoengine.report", resources: ["*"], probe })).toBe("approve")
    }

    const captured: SyntheticProviderFixtureSpec[] = []
    const independent = {
      state: structuredClone(createFixtureState()),
      inputs: structuredClone(PSYCHOENGINE_FIXTURE_INPUTS),
      expectedEffects: structuredClone(PSYCHOENGINE_EXPECTED_EFFECTS),
      tools: structuredClone(PSYCHOENGINE_MCP_TOOLS),
      call: callPsychoengineMcp,
      answerAsk: psychoengineAnswerAsk,
    }
    const immutable = {
      state: structuredClone(independent.state),
      inputs: structuredClone(independent.inputs),
      expectedEffects: structuredClone(independent.expectedEffects),
      tools: structuredClone(independent.tools),
      call: independent.call,
      answerAsk: independent.answerAsk,
    }
    const immutableJson = JSON.stringify({
      state: immutable.state,
      inputs: immutable.inputs,
      expectedEffects: immutable.expectedEffects,
      tools: immutable.tools,
    })
    const factory = (spec: SyntheticProviderFixtureSpec): SyntheticProviderFixture => {
      captured.push(spec)
      expect(Object.isFrozen(spec)).toBe(true)
      expect(Object.isFrozen(spec.mcp?.tools)).toBe(true)
      expect(spec.mcp?.tools).toEqual(immutable.tools)
      expect(spec.mcp?.call).toBe(immutable.call)
      expect(spec.answerAsk).toBe(immutable.answerAsk)
      expect(spec.inputs).toEqual(immutable.inputs)
      expect(spec.state).toEqual(immutable.state)
      expect(spec.expectedEffects).toEqual(immutable.expectedEffects)
      return syntheticProviderFixture(spec)
    }
    const options = { session: SESSION, verifyBinary: false }
    const mcpStatus: Record<string, PsychoengineMcpStatus> = { psychoengine: { status: "connected" } }
    const injected = createFixture(factory, { options, mcpStatus })
    expect(isTrustedSyntheticFixture(injected)).toBe(true)
    expect(captured).toHaveLength(1)
    const extended = captured[0] as SyntheticProviderFixtureSpec & {
      readonly options?: Record<string, unknown>
      readonly mcpStatus?: Record<string, unknown>
    }
    expect(extended.options).toEqual(options)
    expect(extended.mcpStatus).toEqual(mcpStatus)
    expect(extended.expectedEffects).toEqual(immutable.expectedEffects)
    expect(extended.state).toEqual(immutable.state)
    expect(extended.inputs).toEqual(immutable.inputs)
    expect(extended.mcp?.tools).toEqual(immutable.tools)
    expect(extended.mcp?.call).toBe(callPsychoengineMcp)
    expect(extended.answerAsk).toBe(psychoengineAnswerAsk)
    expect(captured[0]?.mcp?.tools).toHaveLength(318)
    expect(JSON.stringify({ state: independent.state, inputs: independent.inputs, expectedEffects: independent.expectedEffects, tools: independent.tools })).toBe(immutableJson)
    const plain = createFixture(factory)
    expect(isTrustedSyntheticFixture(plain)).toBe(true)
    const plainSpec = captured[1] as SyntheticProviderFixtureSpec & { readonly options?: unknown; readonly mcpStatus?: unknown }
    expect(plainSpec.options).toBeUndefined()
    expect(plainSpec.mcpStatus).toBeUndefined()
    const overload = createFixture(factory, { options: { verifyBinary: false } })
    expect(isTrustedSyntheticFixture(overload)).toBe(true)
    const overloadSpec = captured[2] as SyntheticProviderFixtureSpec & { readonly options?: unknown }
    expect(overloadSpec.options).toEqual({ verifyBinary: false })
    const controlsOverload = createFixture({ options: { verifyBinary: false } })
    expect(isTrustedSyntheticFixture(controlsOverload)).toBe(true)

    const crossInstanceUrl = `${pathToFileURL(join(repo, "node_modules", "@we-the-rebel-alliance", "plugin-contract", "dist", "chunks", "chunk-QVJLQOP7.js")).href}?cross-instance-factory`
    const crossInstance = (await import(/* @vite-ignore */ crossInstanceUrl)) as {
      readonly syntheticProviderFixture: (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture
      readonly isTrustedSyntheticFixture: (value: unknown) => boolean
    }
    expect(crossInstance.syntheticProviderFixture).not.toBe(syntheticProviderFixture)
    let crossSpec: SyntheticProviderFixtureSpec | undefined
    const crossFixture = createFixture((spec) => {
      crossSpec = spec
      expect(Object.isFrozen(spec)).toBe(true)
      expect(spec.mcp?.tools).toEqual(immutable.tools)
      expect(spec.mcp?.call).toBe(callPsychoengineMcp)
      expect(spec.answerAsk).toBe(psychoengineAnswerAsk)
      return crossInstance.syntheticProviderFixture(spec)
    })
    expect(crossSpec).toBeDefined()
    expect(isTrustedSyntheticFixture(crossFixture)).toBe(false)
    expect(crossInstance.isTrustedSyntheticFixture(crossFixture)).toBe(true)
    expect(crossFixture.plugin).toBe(manifest.plugin.name)
    expect(crossFixture.state).toEqual(immutable.state)
    expect(crossFixture.inputs).toEqual(immutable.inputs)
    expect(crossFixture.expectedEffects).toEqual(immutable.expectedEffects)

    const noInputs = syntheticProviderFixture({
      plugin: manifest.plugin.name,
      state: structuredClone(createFixtureState()) as unknown as Readonly<Record<string, unknown>>,
      expectedEffects: structuredClone(PSYCHOENGINE_EXPECTED_EFFECTS),
    })
    expect(() => createFixture(() => syntheticProviderFixture({ ...captured[1]!, plugin: "other" }))).toThrow(/fixture for other/)
    expect(() => createFixture(() => syntheticProviderFixture({ ...captured[1]!, state: {} }))).toThrow(/different state/)
    expect(() => createFixture(() => syntheticProviderFixture({ ...captured[1]!, inputs: {} }))).toThrow(/different inputs/)
    expect(() => createFixture(() => syntheticProviderFixture({ ...captured[1]!, expectedEffects: {} }))).toThrow(/different expected effects/)
    expect(() => createFixture(() => syntheticProviderFixture({ plugin: manifest.plugin.name, inputs: structuredClone(PSYCHOENGINE_FIXTURE_INPUTS), expectedEffects: {}, mcp: { tools: [], call: callPsychoengineMcp } }))).toThrow(/different state|different expected effects/)
    expect(() => createFixture(() => noInputs)).toThrow(/different inputs/)
    expect(() => createFixture(() => syntheticProviderFixture({ plugin: manifest.plugin.name }))).toThrow(/different state/)
    expect(() =>
      createFixture(() => ({ ...captured[1]!, kind: "synthetic-provider-fixture", plugin: manifest.plugin.name }) as unknown as SyntheticProviderFixture),
    ).toThrow(/plain value|unfrozen/)
    expect(() =>
      createFixture((spec) => {
        ;(spec.mcp as { tools: unknown }).tools = []
        return syntheticProviderFixture(spec)
      }),
    ).toThrow(/different|read only|frozen|Cannot assign/i)
  })

  test("rejects fixture controls that would widen authority or repeat newer-kit invalid status", () => {
    for (const key of ["access", "accounts", "allowUntestedHost", "execution"]) {
      expect(() => createFixture({ options: { [key]: true } }), key).toThrow(/reserved/)
    }
    expect(() => createFixture({ options: [] as unknown as Record<string, unknown> })).toThrow(/options must be an object/)
    expect(() => createFixture({ mcpStatus: { psychoengine: { status: "failed" } as unknown as PsychoengineMcpStatus } })).toThrow(
      /error is required/,
    )
    expect(() => createFixture({ mcpStatus: { psychoengine: { status: "needs_auth" } as unknown as PsychoengineMcpStatus } })).toThrow(
      /error is required/,
    )
    expect(() => createFixture({ mcpStatus: { psychoengine: { status: "connected", error: "x" } as unknown as PsychoengineMcpStatus } })).toThrow(
      /only status/,
    )
    expect(() => createFixture({ mcpStatus: { psychoengine: { status: "unknown" } as unknown as PsychoengineMcpStatus } })).toThrow(
      /status is invalid/,
    )
    expect(() => createFixture("not-controls" as unknown as Parameters<typeof createFixture>[0])).toThrow(/controls must be an object/)
  })

  test("applies every simulated stateful operation with exact response, effect and complete state delta", async () => {
    for (const [method, expectation] of statefulMethods) {
      const tool = method.slice("mcp:".length)
      const args = PSYCHOENGINE_RAW_TOOL_ARGUMENTS[tool]!
      const initial = createFixtureState()
      const before = structuredClone(initial)
      const result = await attemptAdapter(tool, args, { state: initial })
      expect(result.ok, `${method}: ${result.error ?? ""}`).toBe(true)
      if (!result.ok) continue
      const expected = PSYCHOENGINE_EXPECTED_EFFECTS[method]
      const expectedAfter = expectedFixtureStateAfter(createFixtureState(), expectation.operation!, args)
      expect(initial, `${method} complete independent state`).toEqual(expectedAfter)
      expect(before, `${method} initial state untouched snapshot`).toEqual(createFixtureState())
      expect(result.effects, `${method} exact effect`).toHaveLength(1)
      expect(result.effects[0]).toMatchObject({
        operation: expectation.operation,
        account: "default",
        target: expectedEffectTarget(expectation.operation!, args),
      })
      expect(effectProblems(result.effects, before, initial, expected), method).toEqual([])
      const requestKey = String(args["requestKey"])
      expect(result.result, `${method} exact response`).toEqual(expectedAfter.applied[requestKey]?.response)
      expect(result.attempts).toBe(1)
      expect(result.observations).toHaveLength(1)
      expect(result.observations[0]).toMatchObject({ server: "psychoengine", tool, operation: expectation.operation, ok: true })
      if (pathOperations.has(expectation.operation!)) {
        const target = expectedEffectTarget(expectation.operation!, args)
        expect(result.effects[0]?.detail).toMatchObject({ path: target })
        expect(Object.keys(initial.tree).length).toBeGreaterThan(0)
      } else {
        expect(initial.tree).toEqual({})
      }
      if (expectation.operation === "scene.patch" || expectation.operation === "tx.commit") {
        expect(initial.revision).toBe("r_1")
      } else {
        expect(initial.revision).toBe("r_0")
      }
      expect(initial.operations[expectation.operation!]).toBe(1)
      expect(initial.toolset.grants).toEqual(["acquire", "commit", "execute", "native", "read", "stage"])
    }
  })

  test("serves every safe read with its known shape and no effect, and refuses restricted reads without success", async () => {
    for (const [method, expectation] of safeReadMethods) {
      const tool = method.slice("mcp:".length)
      const args = PSYCHOENGINE_RAW_TOOL_ARGUMENTS[tool]!
      const state = createFixtureState()
      const before = structuredClone(state)
      const result = await attemptAdapter(tool, args, { state })
      expect(result.ok, `${method}: ${result.error ?? ""}`).toBe(true)
      if (!result.ok) continue
      const operation = expectation.operation!
      expect(result.effects).toEqual([])
      expect(state).toEqual(before)
      expect(result.attempts).toBe(1)
      if (expectation.shape === "operation") {
        expect(result.result).toEqual({ ok: true, operation, revision: "r_0" })
      } else if (expectation.shape === "scene.query") {
        expect(result.result).toEqual({ rows: [{ id: "camera", name: "Opening" }], total: 1, revision: "r_0" })
      } else if (expectation.shape === "project.validate") {
        expect(result.result).toEqual({ verdict: "pass", issues: [], revision: "r_0" })
      } else if (expectation.shape === "toolset.list") {
        expect(result.result).toMatchObject({ session: SESSION, generic: "call" })
        expect((result.result as { loaded: string[] }).loaded).toEqual([])
        expect((result.result as { grants: string[] }).grants).toEqual(["acquire", "commit", "execute", "native", "read", "stage"])
      } else if (expectation.shape === "scene.plan") {
        expect(result.result).toEqual({ ok: true, operation, preview: true, revision: "r_0", ops: [], effects: 0 })
      } else if (expectation.shape === "film.preflight") {
        expect(result.result).toEqual({ ok: true, operation, revision: "r_0", ready: true, preview: false })
      } else {
        throw new Error(`unexpected read shape ${expectation.shape} for ${method}`)
      }
    }
    for (const [method] of restrictedReadMethods) {
      const tool = method.slice("mcp:".length)
      const state = createFixtureState()
      const before = structuredClone(state)
      const result = await attemptAdapter(tool, { session: SESSION }, { state })
      expect(result.ok, `${method} restricted read`).toBe(false)
      expect(result.error, method).toMatch(/UNAVAILABLE: .*native\/provider transport/)
      expect(result.effects).toEqual([])
      expect(state).toEqual(before)
      expect(result.attempts).toBe(1)
      const rejected = await attemptAdapter(tool, {}, { state })
      expect(rejected.ok, `${method} wrong session`).toBe(false)
      expect(rejected.error, method).toMatch(/different session/)
      expect(rejected.effects).toEqual([])
      expect(state).toEqual(before)
    }
  })

  test("rejects every restricted non-read route without contrived provider success or state change", async () => {
    for (const [method, expectation] of restrictedMutationMethods) {
      const tool = method.slice("mcp:".length)
      const args = PSYCHOENGINE_RAW_TOOL_ARGUMENTS[tool]!
      const state = createFixtureState()
      const before = structuredClone(state)
      const result = await attemptAdapter(tool, args, { state })
      expect(result.ok, `${method} restricted mutation`).toBe(false)
      expect(result.error, method).toMatch(/UNAVAILABLE: .*native\/provider transport/)
      expect(result.effects).toEqual([])
      expect(state).toEqual(before)
      expect(result.attempts).toBe(1)
      expect(result.observations[0]).toMatchObject({ tool, operation: expectation.operation, ok: false })
    }
  })

  test("dispatches call reads and writes, preserves replay response with zero second effect, and rejects malformed calls", async () => {
    const readState = createFixtureState()
    const readBefore = structuredClone(readState)
    const read = await attemptAdapter("call", { name: "scene.query", session: SESSION, args: {} }, { state: readState })
    expect(read.ok).toBe(true)
    if (read.ok) expect(read.result).toEqual({ rows: [{ id: "camera", name: "Opening" }], total: 1, revision: "r_0" })
    expect(read.effects).toEqual([])
    expect(readState).toEqual(readBefore)

    const state = createFixtureState()
    const before = structuredClone(state)
    const args = structuredClone(CALL_TOOL_ARGUMENTS) as { readonly name: string; readonly session: string; readonly args: Record<string, unknown> }
    const first = await attemptAdapter("call", args, { state })
    expect(first.ok, first.ok ? "" : first.error).toBe(true)
    if (!first.ok) return
    expect(first.effects).toHaveLength(1)
    expect(first.effects[0]).toMatchObject({ operation: "scene.patch", account: "default", target: "revision" })
    expect(state.revision).toBe("r_1")
    expect(state.operations["scene.patch"]).toBe(1)
    expect(first.attempts).toBe(1)
    const expectedAfter = expectedFixtureStateAfter(createFixtureState(), "scene.patch", { session: SESSION, ...args.args })
    expect(state).toEqual(expectedAfter)
    expect(effectProblems(first.effects, before, state, PSYCHOENGINE_EXPECTED_EFFECTS["mcp:call"]!)).toEqual([])

    const afterFirst = structuredClone(state)
    const replay = await attemptAdapter("call", { name: args.name, session: args.session, args: {...args.args} }, { state })
    expect(replay.ok).toBe(true)
    if (replay.ok) expect(replay.result).toEqual(first.result)
    expect(replay.effects).toEqual([])
    expect(state).toEqual(afterFirst)
    expect(replay.attempts).toBe(1)
    expect(replay.observations[0]?.replayed).toBe(true)

    const conflictArgs = { name: "scene.patch", session: SESSION, args: { ops: [{ op: "changed" }], requestKey: String(args.args["requestKey"]) } }
    const conflict = await attemptAdapter("call", conflictArgs, { state })
    expect(conflict.ok).toBe(false)
    expect(conflict.error).toMatch(/request_key_conflict/)
    expect(conflict.effects).toEqual([])
    expect(state).toEqual(afterFirst)
    expect(conflict.attempts).toBe(1)

    for (const [label, badArgs, pattern] of [
      ["unknown operation", { name: "unknown.operation", session: SESSION, args: {} }, /unknown_operation/],
      ["extra top-level", { name: "scene.query", session: SESSION, args: {}, extra: true }, /unexpected argument extra/],
      ["missing args", { name: "scene.query", session: SESSION }, /missing argument args/],
      ["non-object args", { name: "scene.query", session: SESSION, args: null }, /args as an object/],
      ["wrong session", { name: "scene.query", session: "s_other", args: {} }, /different session/],
      ["keyless write", { name: "scene.patch", session: SESSION, args: { ops: [] } }, /request_key_required/],
      ["unknown inner", { name: "scene.query", session: SESSION, args: { nope: true } }, /unexpected argument nope/],
      ["restricted call", { name: "native.run", session: SESSION, args: { requestKey: "escaped-key" } }, /native\/provider transport/],
    ] as const) {
      const snapshot = structuredClone(state)
      const refused = await attemptAdapter("call", badArgs as Record<string, unknown>, { state })
      expect(refused.ok, label).toBe(false)
      expect(refused.error, label).toMatch(pattern)
      expect(refused.effects, label).toEqual([])
      expect(state, label).toEqual(snapshot)
      expect(refused.attempts, label).toBe(1)
      expect(refused.observations, label).toHaveLength(1)
    }
  })

  test("rejects wrong server, account, tool, arguments, path escape, malformed state and recordEffect failure", async () => {
    const baseState = createFixtureState()
    for (const [label, call] of [
      ["foreign server", { server: "other", tool: "scene_patch", args: PSYCHOENGINE_RAW_TOOL_ARGUMENTS["scene_patch"]! }],
      ["call account", { server: "psychoengine", account: "work", tool: "scene_patch", args: PSYCHOENGINE_RAW_TOOL_ARGUMENTS["scene_patch"]! }],
      ["unknown tool", { server: "psychoengine", tool: "mystery_tool", args: { session: SESSION } }],
      ["unknown extra arg", { server: "psychoengine", tool: "scene_patch", args: { session: SESSION, requestKey: "fixture-extra", extra: true } }],
      ["wrong payload", { server: "psychoengine", tool: "project_create", args: { session: SESSION, requestKey: "fixture-bad-path", path: 7 } }],
      ["missing session", { server: "psychoengine", tool: "scene_query", args: {} }],
    ] as const) {
      const state = structuredClone(baseState)
      const direct = await (async () => {
        const effects: Parameters<SyntheticProviderContext["recordEffect"]>[0][] = []
        const observations: PsychoengineAdapterObservation[] = []
        const context: SyntheticProviderContext = {
          state: state as unknown as Record<string, unknown>,
          credentials: {},
          recordEffect: (effect) => void effects.push(effect),
        }
        try {
          await callPsychoengineMcp(
            { server: call.server, ...("account" in call ? { account: call.account } : {}), tool: call.tool, arguments: call.args as Record<string, unknown> },
            context,
            (entry) => void observations.push(entry),
          )
          return { ok: true as const, effects, observations }
        } catch (error) {
          return { ok: false as const, error: error instanceof Error ? error.message : String(error), effects, observations }
        }
      })()
      expect(direct.ok, label).toBe(false)
      expect(direct.effects, label).toEqual([])
      expect(state, label).toEqual(baseState)
    }

    const contextAccount = await (async () => {
      const effects: Parameters<SyntheticProviderContext["recordEffect"]>[0][] = []
      try {
        await callPsychoengineMcp(
          { server: "psychoengine", tool: "scene.query", arguments: { session: SESSION } },
          { state: createFixtureState() as unknown as Record<string, unknown>, account: "work", credentials: {}, recordEffect: (effect) => void effects.push(effect) },
        )
        return { ok: true as const, effects }
      } catch (error) {
        return { ok: false as const, error: error instanceof Error ? error.message : String(error), effects }
      }
    })()
    expect(contextAccount.ok).toBe(false)
    if (!contextAccount.ok) expect(contextAccount.error).toMatch(/no account routing/)
    expect(contextAccount.effects).toEqual([])

    for (const operation of pathOperations) {
      const tool = operation.replaceAll(".", "_")
      const escapedArgs = operation === "project.create"
        ? { session: SESSION, requestKey: `fixture-escape-${tool}`, path: "../escape" }
        : { session: SESSION, requestKey: `fixture-escape-${tool}`, output: "../escape/file.svg" }
      const state = createFixtureState()
      const before = structuredClone(state)
      const result = await attemptAdapter(tool, escapedArgs, { state })
      expect(result.ok, `${operation} escape`).toBe(false)
      expect(result.error, operation).toMatch(/path_outside_root/)
      expect(result.effects).toEqual([])
      expect(state).toEqual(before)
    }

    const malformed = await attemptAdapter("scene_patch", PSYCHOENGINE_RAW_TOOL_ARGUMENTS["scene_patch"]!, {
      state: { revision: "bad", operations: {}, toolset: { loaded: [], grants: [] }, tree: {}, applied: {} },
    })
    expect(malformed.ok).toBe(false)
    expect(malformed.error).toMatch(/revision is malformed/)
    expect(malformed.attempts).toBe(1)

    const uncertainState = createFixtureState()
    const beforeUncertain = structuredClone(uncertainState)
    const uncertainArgs = PSYCHOENGINE_RAW_TOOL_ARGUMENTS["scene_patch"]!
    const uncertain = await attemptAdapter("scene_patch", uncertainArgs, {
      state: uncertainState,
      recordEffect: () => {
        throw new Error("UNAVAILABLE: synthetic uncertain after effect")
      },
    })
    expect(uncertain.ok).toBe(false)
    expect(uncertain.error).toMatch(/uncertain after effect/)
    expect(uncertain.effects, "the effect was applied and observed before the uncertain failure").toHaveLength(1)
    expect(uncertain.effects[0]).toMatchObject({ operation: "scene.patch", account: "default", target: "revision" })
    const expectedUncertainState = expectedFixtureStateAfter(createFixtureState(), "scene.patch", uncertainArgs)
    expect(uncertainState, "the complete applied state matches the independent expectation").toEqual(expectedUncertainState)
    expect(uncertainState, "the applied state really changed").not.toEqual(beforeUncertain)
    expect(uncertainState.applied[String(uncertainArgs["requestKey"])]).toEqual(
      expectedUncertainState.applied[String(uncertainArgs["requestKey"])],
    )
    expect(uncertain.attempts).toBe(1)
    const afterUncertain = structuredClone(uncertainState)
    const retry = await attemptAdapter("scene_patch", uncertainArgs, { state: uncertainState })
    expect(retry.ok, "retry returns the stored provider response without reapplying").toBe(true)
    if (retry.ok) {
      expect(retry.result).toEqual(expectedUncertainState.applied[String(uncertainArgs["requestKey"])]?.response)
    }
    expect(retry.effects).toEqual([])
    expect(retry.attempts).toBe(1)
    expect(retry.observations[0]?.replayed).toBe(true)
    expect(uncertainState).toEqual(afterUncertain)
  })

  test("validates toolset transitions, caller values, sibling isolation and malformed missing or wrong payloads", async () => {
    const loadState = createFixtureState()
    const load = await attemptAdapter("toolset_load", PSYCHOENGINE_RAW_TOOL_ARGUMENTS["toolset_load"]!, { state: loadState })
    expect(load.ok).toBe(true)
    if (load.ok) expect(load.result).toEqual({ session: SESSION, loaded: ["scene"], requestKey: "fixture-toolset_load", added: ["scene"], removed: [] })
    expect(loadState.toolset.loaded).toEqual(["scene"])
    expect(loadState.revision).toBe("r_0")
    const unloadState = structuredClone(loadState)
    const unload = await attemptAdapter("toolset_unload", PSYCHOENGINE_RAW_TOOL_ARGUMENTS["toolset_unload"]!, { state: unloadState })
    expect(unload.ok).toBe(true)
    if (unload.ok) expect(unload.result).toEqual({ session: SESSION, loaded: [], requestKey: "fixture-toolset_unload", added: [], removed: ["scene"] })
    expect(unloadState.toolset.loaded).toEqual([])
    expect(loadState.toolset.loaded, "sibling state isolated").toEqual(["scene"])
    expect(load.effects[0]).toMatchObject({ operation: "toolset.load", target: "scene" })
    expect(effectProblems(load.effects, createFixtureState(), loadState, PSYCHOENGINE_EXPECTED_EFFECTS["mcp:toolset_load"])).toEqual([])

    const readState = createFixtureState()
    const readBefore = structuredClone(readState)
    const scenePlan = await attemptAdapter("scene_plan", { session: SESSION, ops: [{ op: "preserve-me", value: 7 }] }, { state: readState })
    expect(scenePlan.ok).toBe(true)
    if (scenePlan.ok) expect((scenePlan.result as { ops: unknown[] }).ops).toEqual([{ op: "preserve-me", value: 7 }])
    expect(readState).toEqual(readBefore)
    const planWrongPayload = await attemptAdapter("scene_plan", { session: SESSION, ops: "not-array" }, { state: readState })
    expect(planWrongPayload.ok).toBe(false)
    expect(planWrongPayload.error).toMatch(/ops must be an array/)
    const badDomains = await attemptAdapter("toolset_load", { session: SESSION, requestKey: "fixture-bad-domains", domains: ["Bad Domain"] }, { state: createFixtureState() })
    expect(badDomains.ok).toBe(false)
    expect(badDomains.error).toMatch(/invalid domain/)
    const emptyDomains = await attemptAdapter("toolset_load", { session: SESSION, requestKey: "fixture-empty-domains", domains: [] }, { state: createFixtureState() })
    expect(emptyDomains.ok).toBe(false)
    expect(emptyDomains.error).toMatch(/supply 1 to 128/)
    const pathTargetResult = await attemptAdapter(
      "project_create",
      { session: SESSION, requestKey: "fixture-path-target", path: "route-created/1" },
      { state: createFixtureState() },
    )
    expect(pathTargetResult.ok).toBe(true)
    if (pathTargetResult.ok) {
      expect(pathTargetResult.effects[0]?.target).toBe("/synthetic-project/route-created/1")
      expect(pathTargetResult.result).toMatchObject({ project: "/synthetic-project/route-created/1" })
      expect(pathTargetResult.state.tree["dir:route-created/1"]).toBe("")
    }
    const sibling = structuredClone(pathTargetResult.state)
    const renderResult = await attemptAdapter(
      "render_capture",
      { session: SESSION, requestKey: "fixture-render-capture", output: "route-capture/4/still.svg" },
      { state: createFixtureState() },
    )
    expect(renderResult.ok).toBe(true)
    if (renderResult.ok) {
      expect(renderResult.state.tree["file:route-capture/4/still.svg"]).toMatch(/^[0-9]+:[a-f0-9]{64}$/)
      expect(renderResult.result).toMatchObject({ outputPath: "/synthetic-project/route-capture/4/still.svg", previewAsset: "synthetic-svg" })
    }
    expect(sibling, "path sibling state unchanged").toEqual(pathTargetResult.state)
    expect(pathTargetResult.state.tree["file:route-capture/4/still.svg"]).toBeUndefined()
  })

  test("negative controls catch missing, double, wrong-operation, wrong-account, wrong-target and tampered state claims", async () => {
    const method = "mcp:scene_patch"
    const tool = "scene_patch"
    const args = PSYCHOENGINE_RAW_TOOL_ARGUMENTS[tool]!
    const before = createFixtureState()
    const result = await attemptAdapter(tool, args, { state: createFixtureState() })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const expected = PSYCHOENGINE_EXPECTED_EFFECTS[method]!
    expect(effectProblems(result.effects, before, result.state, expected)).toEqual([])
    const effect = result.effects[0]!
    expect(effectProblems([], before, result.state, expected).join(" ")).toContain("not exactly one")
    expect(effectProblems([effect, effect], before, result.state, expected).join(" ")).toContain("not exactly one")
    expect(effectProblems([{ ...effect, operation: "wrong.operation" }], before, result.state, expected).join(" ")).toContain("operation")
    expect(effectProblems([{ ...effect, account: "work" }], before, result.state, expected).join(" ")).toContain("account")
    expect(effectProblems([{ ...effect, target: "wrong-target" }], before, result.state, expected).join(" ")).toContain("target")
    expect(effectProblems(result.effects, before, result.state, undefined).join(" ")).toContain("no expected effect")
    const tamperedAfter = structuredClone(result.state)
    tamperedAfter.operations["scene.patch"] = 99
    expect(effectProblems(result.effects, before, tamperedAfter, expected).join(" ")).toContain("after state differs")
    expect(effectProblems(result.effects, before, before, expected).join(" ")).toContain("unchanged")
    const tamperedBefore = { ...structuredClone(before), revision: "r_9" }
    expect(effectProblems(result.effects, tamperedBefore, result.state, expected).join(" ")).toContain("before state differs")
    const wrongState = structuredClone(result.state)
    wrongState.tree["dir:rogue"] = ""
    expect(effectProblems(result.effects, before, wrongState, expected).join(" ")).toContain("after state differs")
    const pathExpected = PSYCHOENGINE_EXPECTED_EFFECTS["mcp:project_create"]!
    const pathWrong = { ...structuredClone(createFixtureState()), revision: "r_1" }
    expect(stateProblems(createFixtureState(), pathWrong, pathExpected).join(" ")).toContain("after state differs")
  })

  test("isolates stored replay responses, fingerprints original payloads and rejects path-type conflicts with no effects", async () => {
    const state = createFixtureState()
    const args = structuredClone(CALL_TOOL_ARGUMENTS) as { readonly name: string; readonly session: string; readonly args: Record<string, unknown> }
    const first = await attemptAdapter("call", args, { state })
    expect(first.ok, first.ok ? "" : first.error).toBe(true)
    if (!first.ok) return
    const originalResponse = structuredClone(first.result)
    const storedBefore = structuredClone(state)
    expect(first.result, "first reply is an isolated copy").not.toBe(storedBefore.applied[String(args.args["requestKey"])]?.response)
    ;(first.result as Record<string, unknown>)["revision"] = "r_99"
    ;(first.result as Record<string, unknown>)["operation"] = "mutated"
    expect(state, "mutating the first reply does not mutate stored state").toEqual(storedBefore)
    const replay = await attemptAdapter("call", structuredClone(args), { state })
    expect(replay.ok).toBe(true)
    if (replay.ok) expect(replay.result).toEqual(originalResponse)
    expect(replay.effects).toEqual([])
    expect(state).toEqual(storedBefore)

    const pathState = createFixtureState()
    const created = await attemptAdapter("project_create", { session: SESSION, requestKey: "folder-key", path: "folder" }, { state: pathState })
    expect(created.ok).toBe(true)
    const afterCreated = structuredClone(pathState)
    const exact = await attemptAdapter("project_create", { session: SESSION, requestKey: "folder-key", path: "./folder" }, { state: pathState })
    expect(exact.ok, "same key with a changed original path payload conflicts").toBe(false)
    if (!exact.ok) expect(exact.error).toMatch(/request_key_conflict/)
    expect(exact.effects).toEqual([])
    expect(pathState).toEqual(afterCreated)
    const exactReplay = await attemptAdapter("project_create", { session: SESSION, requestKey: "folder-key", path: "folder" }, { state: pathState })
    expect(exactReplay.ok).toBe(true)
    expect(exactReplay.effects).toEqual([])
    expect(pathState).toEqual(afterCreated)

    const conflict = await attemptAdapter(
      "render_capture",
      { session: SESSION, requestKey: "capture-folder-key", output: "folder" },
      { state: pathState },
    )
    expect(conflict.ok, "file output on an existing directory conflicts").toBe(false)
    if (!conflict.ok) expect(conflict.error).toMatch(/path_conflict/)
    expect(conflict.effects).toEqual([])
    expect(pathState).toEqual(afterCreated)
    expect(pathState.tree["dir:folder"]).toBe("")
    expect(pathState.tree["file:folder"]).toBeUndefined()

    const fileState = createFixtureState()
    const fileCreated = await attemptAdapter("render_capture", { session: SESSION, requestKey: "file-key", output: "file" }, { state: fileState })
    expect(fileCreated.ok).toBe(true)
    const afterFile = structuredClone(fileState)
    const dirConflict = await attemptAdapter("project_create", { session: SESSION, requestKey: "directory-key", path: "file" }, { state: fileState })
    expect(dirConflict.ok, "directory on an existing file conflicts").toBe(false)
    if (!dirConflict.ok) expect(dirConflict.error).toMatch(/path_conflict/)
    expect(dirConflict.effects).toEqual([])
    expect(fileState).toEqual(afterFile)
    const nestedConflict = await attemptAdapter("render_capture", { session: SESSION, requestKey: "nested-key", output: "file/child.svg" }, { state: fileState })
    expect(nestedConflict.ok, "child under an existing file conflicts").toBe(false)
    if (!nestedConflict.ok) expect(nestedConflict.error).toMatch(/path_conflict/)
    expect(nestedConflict.effects).toEqual([])
    expect(fileState).toEqual(afterFile)
  })

  test("preserves null arguments in observations and counts each attempted call including refusals", async () => {
    const state = createFixtureState()
    const before = structuredClone(state)
    const observations: PsychoengineAdapterObservation[] = []
    const effects: Parameters<SyntheticProviderContext["recordEffect"]>[0][] = []
    const context: SyntheticProviderContext = {
      state: state as unknown as Record<string, unknown>,
      credentials: {},
      recordEffect: (effect) => void effects.push(effect),
    }
    await expect(
      callPsychoengineMcp(
        { server: "psychoengine", tool: "scene_query", arguments: null as unknown as Record<string, unknown> },
        context,
        (observation) => void observations.push(observation),
      ),
    ).rejects.toThrow(/arguments must be an object/)
    expect(observations).toHaveLength(1)
    expect(observations[0]?.arguments, "null call arguments preserved").toBeNull()
    expect(observations[0]?.ok).toBe(false)
    expect(effects).toEqual([])
    expect(state).toEqual(before)

    let total = 0
    const traceContext: SyntheticProviderContext = {
      state: createFixtureState() as unknown as Record<string, unknown>,
      credentials: {},
      recordEffect: () => undefined,
    }
    const seen: PsychoengineAdapterObservation[] = []
    const observe = (observation: PsychoengineAdapterObservation) => {
      total += 1
      seen.push(observation)
    }
    const calls = [
      { tool: "scene_patch", arguments: { session: SESSION, requestKey: "attempt-one" } },
      { tool: "scene_patch", arguments: { session: SESSION, requestKey: "attempt-one" } },
      { tool: "scene_query", arguments: { session: "wrong" } },
      { tool: "scene_query", arguments: null },
    ]
    for (const call of calls) {
      await callPsychoengineMcp(
        { server: "psychoengine", tool: call.tool, arguments: call.arguments as unknown as Record<string, unknown> },
        traceContext,
        observe,
      ).catch(() => undefined)
    }
    expect(total, "actual observer count across mixed attempts").toBe(4)
    expect(seen).toHaveLength(4)
    expect(seen.map((entry) => entry.tool)).toEqual(["scene_patch", "scene_patch", "scene_query", "scene_query"])
    expect(seen.map((entry) => entry.ok)).toEqual([true, true, false, false])
    expect(seen[3]?.arguments).toBeNull()
    expect(seen[1]?.replayed).toBe(true)
  })

  test("keeps the independent route mapping and tool inventory aligned with the manifest and reviewed expectations", () => {
    expect(methods).toHaveLength(320)
    expect(Object.keys(expectations.methods).sort()).toEqual(Object.keys(manifest.methods).sort())
    for (const [method, expectation] of methods) {
      const declared = manifest.methods[method]
      expect(declared, method).toBeDefined()
      expect(declared!.class, method).toBe(expectation.class)
      if (expectation.operation !== null) {
        expect(declared!.operations, method).toEqual([expectation.operation])
        if (restrictedOperations.has(expectation.operation)) {
          expect(PSYCHOENGINE_EXPECTED_EFFECTS[method], method).toBeUndefined()
        }
      }
    }
    expect(positiveArgs("scene.patch", 1, "k") && typeof positiveArgs("scene.patch", 1, "k")).toBe("object")
    expect(operationOf("mcp:scene_patch")).toBe("scene.patch")
    expect(toolsetOperations.has("toolset.load")).toBe(true)
    expect(Object.keys(PSYCHOENGINE_EXPECTED_EFFECTS).every((key) => key === "mcp:call" || statefulMethods.some(([method]) => method === key))).toBe(true)
  })
})
