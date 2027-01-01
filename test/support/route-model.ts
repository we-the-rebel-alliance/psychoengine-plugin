/**
 * Shared independent route mapping and synthetic provider state authority for the PsychoEngine tests.
 *
 * The mapping comes from the reviewed `test/fixtures/route-expectations.json`; the state deltas reproduce the
 * deterministic `fake-pe` contract without consulting the packed plugin, the fixture's expected table or the adapter.
 * The packed route suite and the programmatic synthetic fixture both read this module so their expectations cannot
 * drift apart.
 */
import { createHash } from "node:crypto"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join, relative, sep } from "node:path"
import { fileURLToPath } from "node:url"

export const repo = fileURLToPath(new URL("../../", import.meta.url))
export const fakePe = join(repo, "test", "fixtures", "fake-pe.mjs")
export const previewAsset = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="#3454bc"/></svg>\n'
export const SYNTHETIC_PROJECT_ROOT = "/synthetic-project"
export const CALL_TOOL_ARGUMENTS = {
  name: "scene.patch",
  session: "s_fake",
  args: { ops: [], requestKey: "fixture-call-scene-patch" },
} as const

export interface RouteExpectation {
  readonly class: "read" | "write" | "export" | "delete" | "send" | "share" | "admin"
  readonly kind: "plugin" | "dispatcher" | "operation"
  readonly operation: string | null
  readonly operations: readonly string[]
  readonly domain: string | null
  readonly boundary: "positive-invalid" | "dispatcher" | "stateful-invalid-denied" | "restricted-denied" | "restricted-invalid"
  readonly shape: string
  readonly invalidRoute: "rpc" | "dispatcher" | "direct" | "direct-keyless" | "dispatcher-only" | "permission" | "direct-session"
  readonly restricted?: string
}

export const expectations = JSON.parse(readFileSync(join(repo, "test", "fixtures", "route-expectations.json"), "utf8")) as {
  readonly methods: Record<string, RouteExpectation>
}
export const methods = Object.entries(expectations.methods)
export const fixedReadOperations = new Set(["guide", "search", "describe", "session.list", "session.attach"])
export const toolsetOperations = new Set(["toolset.load", "toolset.unload"])
export const pathOperations = new Set(["project.create", "export.web", "render.export", "render.capture"])
export const restrictedOperations = new Set(
  methods
    .filter(([, expectation]) => expectation.boundary === "restricted-denied" || expectation.boundary === "restricted-invalid")
    .flatMap(([, expectation]) => (expectation.operation === null ? [] : [expectation.operation])),
)

const liveTools = JSON.parse(readFileSync(join(repo, "test", "fixtures", "live-tools.json"), "utf8")) as {
  readonly tools: readonly { readonly domain: string }[]
}
const domainCounts = new Map<string, number>()
for (const tool of liveTools.tools) domainCounts.set(tool.domain, (domainCounts.get(tool.domain) ?? 0) + 1)
export const PSYCHOENGINE_DOMAIN_INVENTORY: readonly { readonly domain: string; readonly count: number }[] = [...domainCounts.entries()]
  .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  .map(([domain, count]) => ({ domain, count }))

export function actionOf(method: string): string {
  return `psychoengine_${method.startsWith("mcp:") ? method.slice(4) : method}`
}

export function jsonLines(file: string): Record<string, unknown>[] {
  if (!existsSync(file)) return []
  return readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map((line) => JSON.parse(line) as Record<string, unknown>)
}

export function treeState(root: string): Record<string, string> {
  const found: Record<string, string> = {}
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const full = join(directory, entry.name)
      const rel = relative(root, full).split(sep).join("/")
      if (entry.isDirectory()) {
        found[`dir:${rel}`] = ""
        visit(full)
      } else if (entry.isFile()) {
        const bytes = readFileSync(full)
        found[`file:${rel}`] = `${bytes.length}:${createHash("sha256").update(bytes).digest("hex")}`
      } else {
        found[`other:${rel}`] = ""
      }
    }
  }
  if (existsSync(root)) visit(root)
  return found
}

export const syntheticStateFile = (stateDir: string) => join(stateDir, "fake-state.json")
export const rawState = (stateDir: string): string | null => {
  const file = syntheticStateFile(stateDir)
  return existsSync(file) ? readFileSync(file, "utf8") : null
}

export interface SyntheticState {
  readonly revision: string
  readonly operations: Record<string, number>
  readonly toolset: { readonly loaded: string[]; readonly grants: string[] }
}

export function syntheticState(stateDir: string): SyntheticState {
  const raw = rawState(stateDir)
  if (raw === null) return { revision: "r_0", operations: {}, toolset: { loaded: [], grants: ["acquire", "commit", "execute", "native", "read", "stage"] } }
  return JSON.parse(raw) as SyntheticState
}

export function expectedStateAfter(
  before: SyntheticState,
  operation: string,
  domains: readonly string[] = ["scene"],
): SyntheticState {
  const operations = { ...before.operations }
  operations[operation] = (operations[operation] ?? 0) + 1
  let revision = before.revision
  if (operation === "scene.patch" || operation === "tx.commit") {
    const match = /^r_(\d+)$/.exec(before.revision)
    if (match === null) throw new Error(`unexpected synthetic revision ${before.revision}`)
    revision = `r_${Number(match[1]) + 1}`
  }
  let loaded = [...before.toolset.loaded].sort()
  if (operation === "toolset.load") loaded = [...new Set([...loaded, ...domains])].sort()
  if (operation === "toolset.unload") loaded = loaded.filter((entry) => !domains.includes(entry)).sort()
  return { revision, operations, toolset: { loaded, grants: [...before.toolset.grants].sort() } }
}

export function expectedPathTree(
  before: Record<string, string>,
  operation: string,
  projectRoot: string,
  target: string,
): Record<string, string> {
  const expected = { ...before }
  const relativeTarget = relative(projectRoot, target).split(sep).join("/")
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

export function positiveArgs(operation: string, index: number, requestKey: string): Record<string, unknown> {
  if (operation === "project.create") return { session: "s_fake", requestKey, path: `route-created/${index}` }
  if (operation === "export.web") return { session: "s_fake", requestKey, output: `route-export/${index}/index.html` }
  if (operation === "render.export") return { session: "s_fake", requestKey, output: `route-render-export/${index}/still.svg` }
  if (operation === "render.capture") return { session: "s_fake", requestKey, output: `route-capture/${index}/still.svg` }
  if (toolsetOperations.has(operation)) return { session: "s_fake", domains: ["scene"], requestKey }
  return { session: "s_fake", requestKey }
}

export function pathTarget(operation: string, index: number, projectRoot: string): string {
  if (operation === "project.create") return join(projectRoot, "route-created", String(index))
  if (operation === "export.web") return join(projectRoot, "route-export", String(index), "index.html")
  if (operation === "render.export") return join(projectRoot, "route-render-export", String(index), "still.svg")
  return join(projectRoot, "route-capture", String(index), "still.svg")
}

export function escapeArgs(operation: string, requestKey: string): Record<string, unknown> {
  if (operation === "project.create") return { session: "s_fake", requestKey, path: "../route-escape-created" }
  if (operation === "export.web") return { session: "s_fake", requestKey, output: "../route-escape-web/index.html" }
  if (operation === "render.export") return { session: "s_fake", requestKey, output: "../route-escape-export/still.svg" }
  return { session: "s_fake", requestKey, output: "../route-escape-capture/still.svg" }
}

function canonicalKey(key: PropertyKey): string {
  if (typeof key === "symbol") return `symbol(${JSON.stringify(Symbol.keyFor(key) ?? null)},${JSON.stringify(key.description ?? null)})`
  return `string(${JSON.stringify(key)})`
}

function canonicalDescriptor(descriptor: PropertyDescriptor): string {
  const enumerable = descriptor.enumerable ? 1 : 0
  const configurable = descriptor.configurable ? 1 : 0
  if ("value" in descriptor) {
    return `data(e${enumerable}w${descriptor.writable ? 1 : 0}c${configurable})=${encodeCanonical(descriptor.value)}`
  }
  return `accessor(e${enumerable}c${configurable})get=${encodeCanonical(descriptor.get)}:set=${encodeCanonical(descriptor.set)}`
}

const canonicalActive = new WeakSet<object>()

function encodeCanonical(value: unknown): string {
  if (value === undefined) return "undefined"
  if (value === null) return "null"
  const kind = typeof value
  if (kind === "number") {
    if (Number.isNaN(value)) return "number:NaN"
    if (value === Infinity) return "number:Infinity"
    if (value === -Infinity) return "number:-Infinity"
    if (Object.is(value, -0)) return "number:-0"
    return `number:${String(value)}`
  }
  if (kind === "bigint") return `bigint:${String(value)}`
  if (kind === "string" || kind === "boolean") return `${kind}:${JSON.stringify(value)}`
  if (kind === "symbol") {
    const symbol = value as symbol
    return `symbol:${JSON.stringify(Symbol.keyFor(symbol) ?? null)}:${JSON.stringify(symbol.description ?? null)}`
  }
  if (kind === "function") {
    const fn = value as { readonly name?: unknown }
    return `function:${JSON.stringify(typeof fn.name === "string" ? fn.name : "")}:${JSON.stringify(String(value))}`
  }
  const object = value as object
  if (canonicalActive.has(object)) return "cycle"
  canonicalActive.add(object)
  try {
    const entriesOf = (keys: readonly PropertyKey[]): string => {
      const encoded = keys
        .map((key) => [canonicalKey(key), key] as const)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([encodedKey, key]) => {
          const descriptor = Object.getOwnPropertyDescriptor(object, key)
          if (descriptor === undefined) throw new Error(`missing own property descriptor ${encodedKey}`)
          return `${encodedKey}:${canonicalDescriptor(descriptor)}`
        })
      return encoded.join(",")
    }
    if (Array.isArray(object)) {
      const lengthDescriptor = Object.getOwnPropertyDescriptor(object, "length")
      if (lengthDescriptor === undefined) throw new Error("array is missing its length descriptor")
      const keys = Reflect.ownKeys(object).filter((key) => key !== "length")
      return `array(length=${object.length},lengthDescriptor=${canonicalDescriptor(lengthDescriptor)},entries={${entriesOf(keys)}})`
    }
    const prototype: unknown = Object.getPrototypeOf(object)
    const prototypeTag =
      prototype === null
        ? "null"
        : prototype === Object.prototype
          ? "Object"
          : `${Object.prototype.toString.call(object)}:${String((prototype as { readonly constructor?: { readonly name?: unknown } }).constructor?.name ?? "unknown")}`
    return `object(proto=${prototypeTag},entries={${entriesOf(Reflect.ownKeys(object))}})`
  } finally {
    canonicalActive.delete(object)
  }
}

export function canonicalJson(value: unknown): string {
  return encodeCanonical(value)
}
export interface AppliedRecord {
  readonly fingerprint: string
  readonly response: Record<string, unknown>
}

/** Mutable synthetic provider state used by the programmatic fixture. */
export interface FixtureState extends SyntheticState {
  readonly tree: Record<string, string>
  readonly applied: Record<string, AppliedRecord>
}

export function createFixtureState(): FixtureState {
  return {
    revision: "r_0",
    operations: {},
    toolset: { loaded: [], grants: ["acquire", "commit", "execute", "native", "read", "stage"] },
    tree: {},
    applied: {},
  }
}

export function pathArgumentKey(operation: string): "path" | "output" {
  return operation === "project.create" ? "path" : "output"
}

export function operationPath(operation: string, args: Readonly<Record<string, unknown>>): string {
  if (!pathOperations.has(operation)) throw new Error(`${operation} is not a path operation`)
  const value = args[pathArgumentKey(operation)]
  if (typeof value !== "string") throw new Error(`${operation} has no path argument`)
  return join(SYNTHETIC_PROJECT_ROOT, ...value.split("/").filter((part) => part !== "" && part !== "."))
}

export function expectedEffectTarget(operation: string, args: Readonly<Record<string, unknown>>): string {
  if (pathOperations.has(operation)) return operationPath(operation, args)
  if (toolsetOperations.has(operation)) {
    const domains = args["domains"]
    if (!Array.isArray(domains)) throw new Error(`${operation} has no domains`)
    return domains.map(String).join(",")
  }
  if (operation === "scene.patch" || operation === "tx.commit") return "revision"
  return operation
}

export function fixtureFingerprint(operation: string, args: Readonly<Record<string, unknown>>): string {
  return canonicalJson([operation, "s_fake", args])
}

export function expectedFixtureResult(
  operation: string,
  args: Readonly<Record<string, unknown>>,
  before: FixtureState,
  after: FixtureState,
): Record<string, unknown> {
  const requestKey = args["requestKey"]
  if (typeof requestKey !== "string" || requestKey === "") throw new Error(`${operation} has no requestKey`)
  const domains = toolsetOperations.has(operation) && Array.isArray(args["domains"]) ? args["domains"].map(String) : ["scene"]
  if (toolsetOperations.has(operation)) {
    return {
      session: "s_fake",
      loaded: [...after.toolset.loaded],
      requestKey,
      added: operation === "toolset.load" ? domains : [],
      removed: operation === "toolset.unload" ? domains : [],
    }
  }
  const target = pathOperations.has(operation) ? operationPath(operation, args) : undefined
  return {
    ok: true,
    operation,
    revision: expectedStateAfter(before, operation, domains).revision,
    requestKey,
    ...(operation === "project.create" && target !== undefined ? { project: target } : {}),
    ...(operation !== "project.create" && target !== undefined ? { outputPath: target } : {}),
    ...(operation === "render.capture" ? { previewAsset: "synthetic-svg" } : {}),
  }
}

/** The exact independent state after one successful stateful operation, including its applied requestKey record. */
export function expectedFixtureStateAfter(
  before: FixtureState,
  operation: string,
  args: Readonly<Record<string, unknown>>,
): FixtureState {
  const domains = toolsetOperations.has(operation) && Array.isArray(args["domains"]) ? args["domains"].map(String) : ["scene"]
  const next = expectedStateAfter(before, operation, domains)
  const target = pathOperations.has(operation) ? operationPath(operation, args) : undefined
  const tree = target === undefined ? before.tree : expectedPathTree(before.tree, operation, SYNTHETIC_PROJECT_ROOT, target)
  const partial: FixtureState = { ...next, tree, applied: before.applied }
  const requestKey = args["requestKey"]
  if (typeof requestKey !== "string" || requestKey === "") throw new Error(`${operation} has no requestKey`)
  return {
    ...partial,
    applied: {
      ...before.applied,
      [requestKey]: {
        fingerprint: fixtureFingerprint(operation, args),
        response: expectedFixtureResult(operation, args, before, partial),
      },
    },
  }
}
