/**
 * The programmatic PsychoEngine synthetic provider fixture for plugin-contract conformance.
 *
 * The fixture is built with the public `syntheticProviderFixture(...)` surface and mirrors the deterministic in-memory
 * MCP backend exercised by the packed route suite: 104 safe stateful operations plus the `call` dispatcher have exact
 * hand-selected inputs, effects and complete before/after state transitions derived from the shared independent route
 * model. Reads have no effects and no state transition. The 37 restricted non-read and 22 restricted read operations are
 * listed in the declared tool inventory and deliberately refuse with UNAVAILABLE; the fixture does not fabricate
 * provider success for native, network, publishing, marketplace, script or runtime-provisioning routes while the pinned
 * native transport is unavailable.
 *
 * PsychoEngine declares no accounts, sources or actions, so this fixture has no synthetic account profiles, no events
 * cursors and no plan/commit methods. The pinned contract v0.8.3 conformance worker is not run by this repository's
 * tests; `createFixture(factory, controls)` lets a separate or newer public `runConformance` inject its own
 * `syntheticProviderFixture` factory and its own trusted identity, with opt-in newer-kit options and mcpStatus controls.
 * Nothing here widens permissions, asserts authority, skips activation or labels a synthetic result as real.
 */
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { isAbsolute, join, relative, resolve, sep } from "node:path"
import {
  type SyntheticAsk,
  type SyntheticAskDecision,
  type SyntheticEffectInput,
  type SyntheticExpectedEffect,
  type SyntheticMcpCall,
  type SyntheticMcpTool,
  type SyntheticProviderContext,
  type SyntheticProviderFixture,
  type SyntheticProviderFixtureSpec,
  syntheticProviderFixture,
} from "@we-the-rebel-alliance/plugin-contract/conformance"
import { manifest } from "../../src/manifest.js"
import {
  CALL_TOOL_ARGUMENTS,
  canonicalJson,
  createFixtureState,
  expectedEffectTarget,
  expectedFixtureStateAfter,
  fixedReadOperations,
  methods,
  pathArgumentKey,
  pathOperations,
  positiveArgs,
  previewAsset,
  repo,
  restrictedOperations,
  SYNTHETIC_PROJECT_ROOT,
  toolsetOperations,
  type FixtureState,
  type RouteExpectation,
} from "../support/route-model.js"

const SESSION = "s_fake"
export const PSYCHOENGINE_FIXTURE_SESSION = SESSION

const PATH_INDEX: Readonly<Record<string, number>> = {
  "project.create": 1,
  "export.web": 2,
  "render.export": 3,
  "render.capture": 4,
}

const liveTools = JSON.parse(readFileSync(join(repo, "test", "fixtures", "live-tools.json"), "utf8")) as {
  readonly tools: readonly { readonly domain: string }[]
}
const DOMAIN_COUNTS = new Map<string, number>()
for (const tool of liveTools.tools) DOMAIN_COUNTS.set(tool.domain, (DOMAIN_COUNTS.get(tool.domain) ?? 0) + 1)
export const PSYCHOENGINE_DOMAIN_INVENTORY: readonly { readonly domain: string; readonly count: number }[] = [...DOMAIN_COUNTS.entries()]
  .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  .map(([domain, count]) => ({ domain, count }))

const TOOL_OPERATIONS = new Map<string, { readonly expectation: RouteExpectation; readonly operation: string }>()
for (const [method, expectation] of methods) {
  if (!method.startsWith("mcp:") || expectation.kind !== "operation" || expectation.operation === null) continue
  TOOL_OPERATIONS.set(method.slice("mcp:".length), { expectation, operation: expectation.operation })
}

const DISPATCH_CALL = CALL_TOOL_ARGUMENTS as {
  readonly name: string
  readonly session: string
  readonly args: Readonly<Record<string, unknown>>
}

function rawArgumentsForTool(tool: string, expectation: RouteExpectation): Record<string, unknown> {
  if (tool === "call") return structuredClone(DISPATCH_CALL) as unknown as Record<string, unknown>
  const operation = expectation.operation!
  if (restrictedOperations.has(operation)) {
    if (expectation.class === "read") return { session: SESSION }
    return positiveArgs(operation, PATH_INDEX[operation] ?? 1, `fixture-${tool}`)
  }
  if (expectation.boundary === "stateful-invalid-denied") {
    return positiveArgs(operation, PATH_INDEX[operation] ?? 1, `fixture-${tool}`)
  }
  return { session: SESSION }
}

export const PSYCHOENGINE_RAW_TOOL_ARGUMENTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = (() => {
  const result: Record<string, Readonly<Record<string, unknown>>> = {}
  for (const [method, expectation] of methods) {
    if (!method.startsWith("mcp:")) continue
    const tool = method.slice("mcp:".length)
    result[tool] = tool === "call" ? (structuredClone(DISPATCH_CALL) as unknown as Record<string, unknown>) : rawArgumentsForTool(tool, expectation)
  }
  return result
})()

export const PSYCHOENGINE_MCP_TOOLS: readonly SyntheticMcpTool[] = Object.keys(PSYCHOENGINE_RAW_TOOL_ARGUMENTS)
  .sort()
  .map((tool) => {
    if (tool === "call") {
      return { name: tool, mutating: true, arguments: structuredClone(PSYCHOENGINE_RAW_TOOL_ARGUMENTS[tool]) }
    }
    const entry = TOOL_OPERATIONS.get(tool)
    if (entry === undefined) throw new Error(`the route model has no operation for ${tool}`)
    return {
      name: tool,
      mutating: entry.expectation.class !== "read",
      arguments: structuredClone(PSYCHOENGINE_RAW_TOOL_ARGUMENTS[tool]),
    }
  })

export const PSYCHOENGINE_FIXTURE_INPUTS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  status: {},
  report: {},
}

const INITIAL_STATE = createFixtureState()

const buildExpectedEffects = (): Record<string, SyntheticExpectedEffect> => {
  const effects: Record<string, SyntheticExpectedEffect> = {}
  const initial = structuredClone(INITIAL_STATE)
  for (const [method, expectation] of methods) {
    if (expectation.kind !== "operation" || expectation.operation === null || expectation.boundary !== "stateful-invalid-denied") continue
    const tool = method.slice("mcp:".length)
    const args = PSYCHOENGINE_RAW_TOOL_ARGUMENTS[tool]!
    const after = expectedFixtureStateAfter(initial, expectation.operation, args)
    effects[method] = {
      operation: expectation.operation,
      account: "default",
      target: expectedEffectTarget(expectation.operation, args),
      state: {
        path: [],
        before: structuredClone(initial),
        after: structuredClone(after),
      },
    }
  }
  const callOperation = DISPATCH_CALL.name
  const callArgs = DISPATCH_CALL.args
  const callAfter = expectedFixtureStateAfter(initial, callOperation, callArgs)
  effects["mcp:call"] = {
    operation: callOperation,
    account: "default",
    target: expectedEffectTarget(callOperation, callArgs),
    state: {
      path: [],
      before: structuredClone(initial),
      after: structuredClone(callAfter),
    },
  }
  return effects
}

export const PSYCHOENGINE_EXPECTED_EFFECTS: Readonly<Record<string, SyntheticExpectedEffect>> = buildExpectedEffects()

const plain = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

function fixtureError(message: string, code?: string): Error {
  const error = new Error(message)
  if (code !== undefined) Object.assign(error, { code })
  return error
}

function unavailable(message: string, code?: string): never {
  if (code !== undefined) throw fixtureError(`${code}: ${message}`, code)
  throw fixtureError(`UNAVAILABLE: ${message}`)
}

function inputInvalid(message: string, code = "INPUT_INVALID"): never {
  throw fixtureError(`${code}: ${message}`, code)
}

function validateState(value: unknown): asserts value is FixtureState {
  if (!plain(value)) unavailable("the synthetic fixture state must be an object")
  if (typeof value["revision"] !== "string" || !/^r_\d+$/.test(value["revision"])) inputInvalid("the fixture state revision is malformed")
  const operations = value["operations"]
  if (!plain(operations)) inputInvalid("the fixture state operations must be an object")
  for (const [operation, count] of Object.entries(operations)) {
    if (typeof count !== "number" || !Number.isInteger(count) || count < 0) inputInvalid(`the fixture state operation counter ${operation} is malformed`)
  }
  const toolset = value["toolset"]
  if (!plain(toolset)) inputInvalid("the fixture state toolset must be an object")
  for (const key of ["loaded", "grants"] as const) {
    const list = toolset[key]
    if (!Array.isArray(list) || list.some((entry) => typeof entry !== "string")) inputInvalid(`the fixture state toolset.${key} is malformed`)
  }
  const tree = value["tree"]
  if (!plain(tree) || Object.values(tree).some((entry) => typeof entry !== "string")) inputInvalid("the fixture state tree is malformed")
  const applied = value["applied"]
  if (!plain(applied)) inputInvalid("the fixture state applied records are malformed")
  for (const [key, record] of Object.entries(applied)) {
    if (!plain(record) || typeof record["fingerprint"] !== "string" || !plain(record["response"])) {
      inputInvalid(`the fixture state applied record ${key} is malformed`)
    }
  }
}

function rejectUnknownArguments(args: Readonly<Record<string, unknown>>, allowed: readonly string[], operation: string): void {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) unavailable(`unexpected argument ${key} for ${operation}`)
  }
}

function requireKeys(args: Readonly<Record<string, unknown>>, required: readonly string[], operation: string): void {
  for (const key of required) {
    if (!Object.hasOwn(args, key)) unavailable(`missing argument ${key} for ${operation}`)
  }
}

function checkSessionValue(value: unknown, mode: "direct" | "dispatcher", fixed: boolean, operation: string): void {
  if (mode === "direct") {
    if (value === undefined) {
      if (fixed) return
      unavailable(`schema loaded for a different session for ${operation}`)
    }
    if (value !== SESSION) unavailable(`schema loaded for a different session for ${operation}`)
    return
  }
  if (value === undefined) {
    if (fixed) return
    unavailable(`schema loaded for a different session for ${operation}`)
  }
  if (value !== SESSION) unavailable(`schema loaded for a different session for ${operation}`)
}

function checkRequestKey(value: unknown, operation: string): asserts value is string {
  if (typeof value !== "string" || value === "") inputInvalid(`requestKey is required for ${operation}`, "request_key_required")
}

function resolvePathArgument(operation: string, args: Readonly<Record<string, unknown>>): string {
  const key = pathArgumentKey(operation)
  const value = args[key]
  if (typeof value !== "string" || value.trim() === "") inputInvalid(`${operation} requires a non-empty path argument`)
  if (value.includes("\0") || value.includes("\\") || isAbsolute(value)) {
    unavailable(`the path is outside the configured project root for ${operation}`, "path_outside_root")
  }
  const resolved = resolve(SYNTHETIC_PROJECT_ROOT, value)
  const inside = relative(SYNTHETIC_PROJECT_ROOT, resolved)
  if (inside === "" || inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    unavailable(`the path is outside the configured project root for ${operation}`, "path_outside_root")
  }
  return resolved
}

interface ValidatedOperation {
  readonly operation: string
  readonly expectation: RouteExpectation
  readonly originalPayload: Readonly<Record<string, unknown>>
  readonly requestKey?: string | undefined
  readonly pathTarget?: string | undefined
  readonly domains?: readonly string[] | undefined
  readonly ops?: readonly unknown[] | undefined
}

function validateOperationArguments(
  operation: string,
  expectation: RouteExpectation,
  rawArgs: Readonly<Record<string, unknown>>,
  mode: "direct" | "dispatcher",
  topSession: unknown,
): ValidatedOperation {
  const fixed = expectation.class === "read" && pendingFixed(operation)
  const args = rawArgs
  const originalPayload = structuredClone(args) as Record<string, unknown>
  if (mode === "direct") {
    rejectUnknownArguments(args, allowedKeysFor(expectation, operation), operation)
  } else {
    rejectUnknownArguments(args, allowedKeysFor(expectation, operation).filter((key) => key !== "session"), operation)
  }
  if (expectation.class === "read") {
    if (mode === "direct") checkSessionValue(args["session"], "direct", fixed, operation)
    else checkSessionValue(topSession, "dispatcher", fixed, operation)
    if (operation === "scene.plan") {
      if (Object.hasOwn(args, "ops") && !Array.isArray(args["ops"])) inputInvalid(`ops must be an array for ${operation}`)
    }
    return {
      operation,
      expectation,
      originalPayload,
      ...(operation === "scene.plan" && Array.isArray(args["ops"]) ? { ops: structuredClone(args["ops"]) } : {}),
    }
  }
  if (mode === "direct") checkSessionValue(args["session"], "direct", false, operation)
  else checkSessionValue(topSession, "dispatcher", false, operation)
  const requestKey = args["requestKey"]
  checkRequestKey(requestKey, operation)
  if (pathOperations.has(operation)) {
    const target = resolvePathArgument(operation, args)
    return { operation, expectation, originalPayload, requestKey, pathTarget: target }
  }
  if (toolsetOperations.has(operation)) {
    const domains = args["domains"]
    if (!Array.isArray(domains) || domains.length === 0 || domains.length > 128) {
      inputInvalid(`supply 1 to 128 registry domains for ${operation}`)
    }
    for (const domain of domains) {
      if (typeof domain !== "string" || !/^[a-z][a-z0-9_-]*$/.test(domain)) inputInvalid(`invalid domain for ${operation}`)
    }
    return { operation, expectation, originalPayload, requestKey, domains: [...(domains as string[])] }
  }
  if (operation === "scene.patch" || operation === "tx.commit") {
    const ops = args["ops"]
    if (ops !== undefined && !Array.isArray(ops)) inputInvalid(`ops must be an array for ${operation}`)
    return { operation, expectation, originalPayload, requestKey, ...(Array.isArray(ops) ? { ops: structuredClone(ops) } : {}) }
  }
  return { operation, expectation, originalPayload, requestKey }
}

function pendingFixed(operation: string): boolean {
  return fixedReadOperations.has(operation)
}

function allowedKeysFor(expectation: RouteExpectation, operation: string): readonly string[] {
  if (expectation.class === "read") {
    if (pendingFixed(operation)) return ["session"]
    return operation === "scene.plan" ? ["session", "ops"] : ["session"]
  }
  if (pathOperations.has(operation)) return ["session", pathArgumentKey(operation), "requestKey"]
  if (toolsetOperations.has(operation)) return ["session", "domains", "requestKey"]
  if (operation === "scene.patch" || operation === "tx.commit") return ["session", "requestKey", "ops"]
  return ["session", "requestKey"]
}

function readAnswer(validated: ValidatedOperation, state: FixtureState): Record<string, unknown> {
  const { operation, expectation } = validated
  const revision = state.revision
  if (expectation.shape === "operation") return { ok: true, operation, revision }
  if (expectation.shape === "scene.query") return { rows: [{ id: "camera", name: "Opening" }], total: 1, revision }
  if (expectation.shape === "project.validate") return { verdict: "pass", issues: [], revision }
  if (expectation.shape === "toolset.list") {
    return {
      session: SESSION,
      domains: PSYCHOENGINE_DOMAIN_INVENTORY.map(({ domain, count }) => ({
        domain,
        count,
        permitted: count,
        loaded: state.toolset.loaded.includes(domain),
      })),
      loaded: [...state.toolset.loaded],
      grants: [...state.toolset.grants],
      compact: ["guide", "search", "describe", "session.open", "session.list", "session.attach", "script.run"],
      generic: "call",
    }
  }
  if (expectation.shape === "scene.plan") {
    return {
      ok: true,
      operation,
      preview: true,
      revision,
      ops: validated.ops === undefined ? [] : structuredClone(validated.ops),
      effects: 0,
    }
  }
  if (expectation.shape === "film.preflight") return { ok: true, operation, revision, ready: true, preview: false }
  unavailable(`the fixture has no read shape for ${operation}`)
}

function nextTree(before: Record<string, string>, operation: string, target: string): Record<string, string> {
  const expected = { ...before }
  const relativeTarget = relative(SYNTHETIC_PROJECT_ROOT, target).split(sep).join("/")
  const parts = relativeTarget.split("/")
  const directories: string[] = []
  for (let position = 0; position < parts.length - 1; position += 1) {
    directories.push(parts.slice(0, position + 1).join("/"))
  }
  if (operation === "project.create") directories.push(relativeTarget)
  for (const directory of directories) expected[`dir:${directory}`] = ""
  if (operation !== "project.create") {
    const bytes = Buffer.from(previewAsset)
    expected[`file:${relativeTarget}`] = `${bytes.length}:${createHash("sha256").update(bytes).digest("hex")}`
  }
  return expected
}

function pathConflict(tree: Record<string, string>, operation: string, target: string): string | undefined {
  const relativeTarget = relative(SYNTHETIC_PROJECT_ROOT, target).split(sep).join("/")
  const parts = relativeTarget.split("/")
  const ancestors: string[] = []
  for (let position = 0; position < parts.length - 1; position += 1) {
    ancestors.push(parts.slice(0, position + 1).join("/"))
  }
  const keys = Object.keys(tree)
  for (const ancestor of ancestors) {
    if (Object.hasOwn(tree, `file:${ancestor}`)) {
      return `the path ${relativeTarget} crosses the existing file ${ancestor} for ${operation}`
    }
  }
  if (operation === "project.create") {
    if (
      Object.hasOwn(tree, `file:${relativeTarget}`) ||
      Object.hasOwn(tree, `dir:${relativeTarget}`) ||
      keys.some((key) => key.startsWith(`dir:${relativeTarget}/`) || key.startsWith(`file:${relativeTarget}/`))
    ) {
      return `the project directory ${relativeTarget} conflicts with an existing file or directory for ${operation}`
    }
    return undefined
  }
  if (
    Object.hasOwn(tree, `dir:${relativeTarget}`) ||
    keys.some((key) => key.startsWith(`dir:${relativeTarget}/`) || key.startsWith(`file:${relativeTarget}/`))
  ) {
    return `the output path ${relativeTarget} conflicts with an existing directory for ${operation}`
  }
  return undefined
}

function mutateState(
  state: FixtureState,
  validated: ValidatedOperation,
  tool: string,
): { readonly state: FixtureState; readonly response: Record<string, unknown>; readonly effect: SyntheticEffectInput } {
  const { operation, expectation, requestKey, pathTarget, domains } = validated
  if (requestKey === undefined) inputInvalid(`requestKey is required for ${operation}`, "request_key_required")
  const fingerprint = canonicalJson([operation, SESSION, validated.originalPayload])
  const existing = Object.hasOwn(state.applied, requestKey) ? state.applied[requestKey] : undefined
  if (existing !== undefined) {
    if (existing.fingerprint !== fingerprint) {
      unavailable(`requestKey was already used for a different operation, argument or session for ${operation}`, "request_key_conflict")
    }
    return {
      state,
      response: structuredClone(existing.response),
      effect: {
        operation,
        account: "default",
        target: pathTarget ?? (domains !== undefined ? domains.join(",") : operation === "scene.patch" || operation === "tx.commit" ? "revision" : operation),
        detail: { tool, operation, class: expectation.class, requestKey, replayed: true },
      },
    }
  }
  if (pathTarget !== undefined) {
    const conflict = pathConflict(state.tree, operation, pathTarget)
    if (conflict !== undefined) unavailable(conflict, "path_conflict")
  }
  const operations = { ...state.operations, [operation]: (state.operations[operation] ?? 0) + 1 }
  let revision = state.revision
  if (operation === "scene.patch" || operation === "tx.commit") {
    const match = /^r_(\d+)$/.exec(state.revision)
    if (match === null) inputInvalid(`unexpected revision ${state.revision}`)
    revision = `r_${Number(match[1]) + 1}`
  }
  let loaded = [...state.toolset.loaded].sort()
  if (operation === "toolset.load") loaded = [...new Set([...loaded, ...(domains ?? [])])].sort()
  if (operation === "toolset.unload") loaded = loaded.filter((entry) => !(domains ?? []).includes(entry)).sort()
  const tree = pathTarget === undefined ? state.tree : nextTree(state.tree, operation, pathTarget)
  const partial: FixtureState = {
    revision,
    operations,
    toolset: { loaded, grants: [...state.toolset.grants].sort() },
    tree,
    applied: state.applied,
  }
  const response: Record<string, unknown> =
    domains !== undefined
      ? {
          session: SESSION,
          loaded: [...loaded],
          requestKey,
          added: operation === "toolset.load" ? [...domains] : [],
          removed: operation === "toolset.unload" ? [...domains] : [],
        }
      : {
          ok: true,
          operation,
          revision,
          requestKey,
          ...(pathTarget === undefined
            ? {}
            : operation === "project.create"
              ? { project: pathTarget }
              : operation === "render.capture"
                ? { outputPath: pathTarget, previewAsset: "synthetic-svg" }
                : { outputPath: pathTarget }),
        }
  const nextState: FixtureState = {
    ...partial,
    applied: { ...state.applied, [requestKey]: { fingerprint, response: structuredClone(response) } },
  }
  const target = pathTarget ?? (domains !== undefined ? domains.join(",") : operation === "scene.patch" || operation === "tx.commit" ? "revision" : operation)
  return {
    state: nextState,
    response: structuredClone(response),
    effect: {
      operation,
      account: "default",
      target,
      detail: {
        tool,
        operation,
        class: expectation.class,
        requestKey,
        ...(pathTarget === undefined ? {} : { path: pathTarget }),
      },
    },
  }
}

export interface PsychoengineAdapterObservation {
  readonly server: unknown
  readonly account?: unknown
  readonly contextAccount?: unknown
  readonly tool: unknown
  operation?: string | undefined
  readonly arguments: unknown
  readonly request: unknown
  ok: boolean
  error?: string | undefined
  replayed?: boolean | undefined
}

function cloneObserved(value: unknown): unknown {
  if (typeof value !== "object" || value === null) return value
  try {
    return structuredClone(value)
  } catch {
    return value
  }
}

async function dispatchPsychoengineMcp(
  call: SyntheticMcpCall,
  context: SyntheticProviderContext,
  observation: PsychoengineAdapterObservation,
): Promise<unknown> {
  if (!plain(context) || typeof context.recordEffect !== "function") unavailable("the fixture context has no recordEffect function")
  validateState(context.state)
  if (!plain(call)) unavailable("the fixture call must be an object")
  for (const key of Object.keys(call)) {
    if (!["server", "account", "tool", "arguments"].includes(key)) unavailable(`unexpected argument ${key} for the fixture call`)
  }
  if (call.server !== "psychoengine") unavailable(`unexpected server ${String(call.server)} for the account-free psychoengine fixture`)
  if (call.account !== undefined || context.account !== undefined) {
    unavailable(`the account-free psychoengine fixture accepts no account routing (${String(call.account ?? context.account)})`)
  }
  if (typeof call.tool !== "string" || !Object.hasOwn(PSYCHOENGINE_RAW_TOOL_ARGUMENTS, call.tool)) {
    unavailable(`the fixture has no tool ${String(call.tool)}`)
  }
  if (!plain(call.arguments)) unavailable("the fixture call arguments must be an object")
  const state = context.state as unknown as FixtureState

  if (call.tool === "call") {
    const args = call.arguments
    rejectUnknownArguments(args, ["name", "args", "session"], "call")
    requireKeys(args, ["name", "args"], "call")
    const operation = args["name"]
    if (typeof operation !== "string" || operation.trim() === "") inputInvalid("call requires a non-empty operation name")
    const inner = args["args"]
    if (!plain(inner)) inputInvalid("call requires args as an object")
    const entry = TOOL_OPERATIONS.get(toolForOperation(operation))
    if (entry === undefined || entry.operation !== operation) unavailable(`unknown operation ${operation}`, "unknown_operation")
    observation.operation = operation
    const validated = validateOperationArguments(operation, entry.expectation, inner, "dispatcher", args["session"])
    if (restrictedOperations.has(operation)) {
      unavailable(`${operation} requires the pinned PsychoEngine native/provider transport and is not simulated by this fixture`)
    }
    if (entry.expectation.class === "read") return readAnswer(validated, state)
    const outcome = mutateState(state, validated, "call")
    if (outcome.state === state) observation.replayed = true
    else Object.assign(state, outcome.state)
    if (outcome.effect.detail?.["replayed"] !== true) context.recordEffect(outcome.effect)
    return outcome.response
  }

  const entry = TOOL_OPERATIONS.get(call.tool)
  if (entry === undefined) unavailable(`the fixture has no operation for ${call.tool}`)
  observation.operation = entry.operation
  const validated = validateOperationArguments(entry.operation, entry.expectation, call.arguments, "direct", call.arguments["session"])
  if (restrictedOperations.has(entry.operation)) {
    unavailable(`${entry.operation} requires the pinned PsychoEngine native/provider transport and is not simulated by this fixture`)
  }
  if (entry.expectation.class === "read") return readAnswer(validated, state)
  const outcome = mutateState(state, validated, call.tool)
  if (outcome.state === state) observation.replayed = true
  else Object.assign(state, outcome.state)
  if (outcome.effect.detail?.["replayed"] !== true) context.recordEffect(outcome.effect)
  return outcome.response
}

function toolForOperation(operation: string): string {
  for (const [tool, entry] of TOOL_OPERATIONS) {
    if (entry.operation === operation) return tool
  }
  return ""
}

/** The actual controlled MCP backend adapter. It records every attempt before validation and dispatches once. */
export async function callPsychoengineMcp(
  call: SyntheticMcpCall,
  context: SyntheticProviderContext,
  observe?: (observation: PsychoengineAdapterObservation) => void,
): Promise<unknown> {
  const observation: PsychoengineAdapterObservation = {
    server: cloneObserved(call?.server),
    ...(call?.account === undefined ? {} : { account: cloneObserved(call.account) }),
    ...(context?.account === undefined ? {} : { contextAccount: cloneObserved(context.account) }),
    tool: cloneObserved(call?.tool),
    arguments: cloneObserved(call?.arguments),
    request: cloneObserved(call),
    ok: false,
  }
  observe?.(observation)
  try {
    const answer = await dispatchPsychoengineMcp(call, context, observation)
    observation.ok = true
    return answer
  } catch (error) {
    observation.error = error instanceof Error ? error.message : String(error)
    throw error
  }
}

/** Deterministic fake person answer for conformance permission asks: refusal denies, every other probe approves. */
export function psychoengineAnswerAsk(ask: SyntheticAsk): SyntheticAskDecision {
  return ask.probe === "refusal" ? "deny" : "approve"
}

export type PsychoengineFixtureFactory = (spec: SyntheticProviderFixtureSpec) => SyntheticProviderFixture

export type PsychoengineMcpStatus =
  | { readonly status: "connected" }
  | { readonly status: "pending" }
  | { readonly status: "disabled" }
  | { readonly status: "failed"; readonly error: string }
  | { readonly status: "needs_auth"; readonly error: string }

/** Newer-kit opt-in controls kept compatible with the pinned factory. Authority fields stay refused. */
export interface PsychoengineFixtureControls {
  readonly options?: Readonly<Record<string, unknown>> | undefined
  readonly mcpStatus?: Readonly<Record<string, PsychoengineMcpStatus>> | undefined
}

interface ExtendedFixtureSpec extends SyntheticProviderFixtureSpec {
  readonly options?: Readonly<Record<string, unknown>> | undefined
  readonly mcpStatus?: Readonly<Record<string, PsychoengineMcpStatus>> | undefined
}

const RESERVED_OPTIONS = new Set(["access", "accounts", "allowUntestedHost", "execution"])

function controlsOf(controls: PsychoengineFixtureControls): PsychoengineFixtureControls {
  if (!plain(controls)) inputInvalid("fixture controls must be an object", "SYNTHETIC_FIXTURE_INVALID")
  if (controls.options !== undefined) {
    if (!plain(controls.options)) inputInvalid("options must be an object", "SYNTHETIC_FIXTURE_INVALID")
    for (const key of Object.keys(controls.options)) {
      if (RESERVED_OPTIONS.has(key)) inputInvalid(`options.${key} is reserved and cannot be supplied by the fixture`, "SYNTHETIC_FIXTURE_INVALID")
    }
  }
  if (controls.mcpStatus !== undefined) {
    if (!plain(controls.mcpStatus)) inputInvalid("mcpStatus must be a map", "SYNTHETIC_FIXTURE_INVALID")
    for (const [name, status] of Object.entries(controls.mcpStatus)) {
      if (!plain(status)) inputInvalid(`mcpStatus.${name} must be an object`, "SYNTHETIC_FIXTURE_INVALID")
      const kind = status["status"]
      if (kind !== "connected" && kind !== "pending" && kind !== "disabled" && kind !== "failed" && kind !== "needs_auth") {
        inputInvalid(`mcpStatus.${name}.status is invalid`, "SYNTHETIC_FIXTURE_INVALID")
      }
      if (kind === "failed" || kind === "needs_auth") {
        if (typeof status["error"] !== "string" || status["error"].trim() === "") {
          inputInvalid(`mcpStatus.${name}.error is required`, "SYNTHETIC_FIXTURE_INVALID")
        }
      } else if (Object.keys(status).length !== 1) {
        inputInvalid(`mcpStatus.${name} must carry only status`, "SYNTHETIC_FIXTURE_INVALID")
      }
    }
  }
  return controls
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null) return value
  if (!Object.isFrozen(value)) Object.freeze(value)
  for (const key of Reflect.ownKeys(value)) {
    if (Array.isArray(value) && key === "length") continue
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor !== undefined && "value" in descriptor) deepFreeze(descriptor.value)
  }
  return value
}

function deeplyFrozenPublic(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return true
  if (!Object.isFrozen(value)) return false
  for (const key of Reflect.ownKeys(value)) {
    if (Array.isArray(value) && key === "length") continue
    if (typeof key !== "string") return false
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined || !descriptor.enumerable || !("value" in descriptor)) return false
    if (!deeplyFrozenPublic(descriptor.value)) return false
  }
  return true
}

interface PreCallExpectation {
  readonly plugin: string
  readonly accounts: string
  readonly state: string
  readonly inputs: string
  readonly expectedEffects: string
  readonly tools: string
  readonly call: unknown
  readonly answerAsk: unknown
  readonly options: string
  readonly mcpStatus: string
}

function validateFactoryResult(
  result: unknown,
  spec: ExtendedFixtureSpec,
  before: PreCallExpectation,
): SyntheticProviderFixture {
  const invalid = (what: string): never =>
    inputInvalid(`the injected syntheticProviderFixture factory returned ${what}`, "SYNTHETIC_FIXTURE_INVALID")
  if (!plain(result)) return invalid("a plain value instead of a trusted fixture")
  const held = result as Record<string, unknown>
  const ownKeys = Reflect.ownKeys(held)
  if (ownKeys.some((key) => typeof key !== "string")) invalid("a fixture with symbol own properties")
  const allowedKeys = new Set(["kind", "plugin", "accounts", "state", "inputs", "expectedEffects", "options", "mcpStatus"])
  for (const key of ownKeys) {
    if (!allowedKeys.has(key as string)) invalid(`a fixture with unexpected own property ${String(key)}`)
  }
  const required = ["kind", "plugin", "accounts", "state", "inputs", "expectedEffects"] as const
  for (const key of required) {
    if (!Object.hasOwn(held, key)) invalid(`a fixture without its own ${key} property`)
  }
  const hasOptions = Object.hasOwn(held, "options")
  const hasMcpStatus = Object.hasOwn(held, "mcpStatus")
  if (hasOptions !== hasMcpStatus) invalid("a fixture with only one of options and mcpStatus")
  for (const key of ownKeys as string[]) {
    const descriptor = Object.getOwnPropertyDescriptor(held, key)
    if (
      descriptor === undefined ||
      !("value" in descriptor) ||
      descriptor.enumerable !== true ||
      descriptor.writable !== false ||
      descriptor.configurable !== false
    ) {
      invalid(`a fixture whose ${key} property is not a frozen enumerable own data property`)
    }
  }
  if (!deeplyFrozenPublic(held)) invalid("a fixture whose public contents are not recursively frozen own data")
  if (held["kind"] !== "synthetic-provider-fixture") invalid("a value without the synthetic-provider-fixture kind")
  if (held["plugin"] !== manifest.plugin.name) invalid(`a fixture for ${String(held["plugin"])} instead of ${manifest.plugin.name}`)
  if (canonicalJson(held["accounts"]) !== before.accounts) invalid("a fixture with accounts that differ from the immutable pre-call reference")
  if (held["state"] && canonicalJson(held["state"]) !== before.state) invalid("a fixture with a different state")
  if (canonicalJson(held["inputs"]) !== before.inputs) invalid("a fixture with different inputs")
  if (canonicalJson(held["expectedEffects"]) !== before.expectedEffects) invalid("a fixture with different expected effects")
  if (hasOptions && canonicalJson(held["options"]) !== before.options) invalid("a fixture with different options")
  if (hasMcpStatus && canonicalJson(held["mcpStatus"]) !== before.mcpStatus) {
    invalid("a fixture with different mcpStatus controls")
  }
  if (canonicalJson(spec.mcp?.tools) !== before.tools) invalid("a factory that changed the tool inventory")
  if (spec.mcp?.call !== before.call) invalid("a factory that changed the MCP callback")
  if (spec.answerAsk !== before.answerAsk) invalid("a factory that changed the ask callback")
  return held as unknown as SyntheticProviderFixture
}

/**
 * Build this exact fixture with any matching public syntheticProviderFixture factory. Passing a newer contract's
 * factory gives the caller the trusted fixture identity its runConformance consumes; the pinned v0.8.3 factory ignores
 * the optional newer-kit controls. Controls are opt-in and never add authority fields. The spec is deeply frozen and
 * the returned fixture is checked against an independent pre-call snapshot so a mismatched factory result is rejected.
 */
export function createFixture(factory?: PsychoengineFixtureFactory, controls?: PsychoengineFixtureControls): SyntheticProviderFixture
export function createFixture(controls: PsychoengineFixtureControls): SyntheticProviderFixture
export function createFixture(
  factoryOrControls: PsychoengineFixtureFactory | PsychoengineFixtureControls = syntheticProviderFixture,
  maybeControls: PsychoengineFixtureControls = {},
): SyntheticProviderFixture {
  const factory = typeof factoryOrControls === "function" ? factoryOrControls : syntheticProviderFixture
  const controls = controlsOf(typeof factoryOrControls === "function" ? maybeControls : factoryOrControls)
  const spec: ExtendedFixtureSpec = deepFreeze({
    plugin: manifest.plugin.name,
    state: structuredClone(INITIAL_STATE) as unknown as Readonly<Record<string, unknown>>,
    inputs: structuredClone(PSYCHOENGINE_FIXTURE_INPUTS),
    expectedEffects: structuredClone(PSYCHOENGINE_EXPECTED_EFFECTS),
    answerAsk: psychoengineAnswerAsk,
    mcp: {
      tools: structuredClone(PSYCHOENGINE_MCP_TOOLS),
      call: callPsychoengineMcp,
    },
    ...(controls.options === undefined ? {} : { options: structuredClone(controls.options) }),
    ...(controls.mcpStatus === undefined ? {} : { mcpStatus: structuredClone(controls.mcpStatus) }),
  })
  const before: PreCallExpectation = {
    plugin: spec.plugin,
    accounts: canonicalJson([]),
    state: canonicalJson(spec.state),
    inputs: canonicalJson(spec.inputs),
    expectedEffects: canonicalJson(spec.expectedEffects),
    tools: canonicalJson(spec.mcp?.tools),
    call: spec.mcp?.call,
    answerAsk: spec.answerAsk,
    options: canonicalJson(controls.options === undefined ? {} : structuredClone(controls.options)),
    mcpStatus: canonicalJson(controls.mcpStatus === undefined ? {} : structuredClone(controls.mcpStatus)),
  }
  const result = factory(spec)
  return validateFactoryResult(result, spec, before)
}

/** The trusted programmatic fixture consumable by the pinned public conformance surface. */
export const psychoengineSyntheticFixture: SyntheticProviderFixture = createFixture()

export { createFixtureState }
export type { FixtureState, SyntheticEffectInput }