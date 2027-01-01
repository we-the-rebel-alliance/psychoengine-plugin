/**
 * Independent checks for synthetic provider effects and state transitions, used by the fixture tests and negative
 * controls. Nothing here calls the fixture adapter or the packed plugin.
 */
import { canonicalJson } from "./route-model.js"

export interface ObservedEffect {
  readonly operation: string
  readonly account?: string | undefined
  readonly target: string
  readonly detail?: Readonly<Record<string, unknown>> | undefined
}

export interface ExpectedEffect {
  readonly operation: string
  readonly account: string
  readonly target: string
  readonly state: {
    readonly path: readonly string[]
    readonly identity?: Readonly<Record<string, unknown>> | undefined
    readonly before?: unknown
    readonly after?: unknown
  }
}

export const sameJson = (left: unknown, right: unknown): boolean => {
  try {
    return canonicalJson(left) === canonicalJson(right)
  } catch {
    return false
  }
}

interface StateLocation {
  readonly present: boolean
  readonly value: unknown
}

export function atPath(root: unknown, path: readonly string[]): StateLocation {
  let current = root
  for (const segment of path) {
    if (typeof current !== "object" || current === null || Array.isArray(current) || !Object.hasOwn(current, segment)) {
      return { present: false, value: undefined }
    }
    current = (current as Record<string, unknown>)[segment]
  }
  return { present: true, value: current }
}

function withoutPath(state: unknown, path: readonly string[]): unknown {
  if (path.length === 0) return null
  if (typeof state !== "object" || state === null || Array.isArray(state)) return state
  const head = path[0]!
  const rest = path.slice(1)
  if (!Object.hasOwn(state, head)) return state
  if (rest.length === 0) {
    const copy = { ...(state as Record<string, unknown>) }
    delete copy[head]
    return copy
  }
  return { ...(state as Record<string, unknown>), [head]: withoutPath((state as Record<string, unknown>)[head], rest) }
}

export function stateProblems(before: unknown, after: unknown, expected: ExpectedEffect | undefined): string[] {
  if (expected === undefined) return ["no expected effect"]
  if (sameJson(before, after)) return ["left provider state unchanged"]
  const transition = expected.state
  if (transition === undefined) return ["changed provider state without a declared expected state transition"]
  if (sameJson(withoutPath(before, transition.path), withoutPath(after, transition.path))) {
    const hasBefore = Object.hasOwn(transition, "before")
    const hasAfter = Object.hasOwn(transition, "after")
    if (transition.path.length === 0) {
      if (hasBefore && !sameJson(before, transition.before)) return ["before state differs from expected"]
      if (hasAfter && !sameJson(after, transition.after)) return ["after state differs from expected"]
    } else {
      const beforeAt = atPath(before, transition.path)
      const afterAt = atPath(after, transition.path)
      if (hasBefore && (!beforeAt.present || !sameJson(beforeAt.value, transition.before))) return ["before state differs from expected"]
      if (hasAfter && (!afterAt.present || !sameJson(afterAt.value, transition.after))) return ["after state differs from expected"]
    }
    return []
  }
  return [`changed provider state outside the declared target path ${JSON.stringify(transition.path)}`]
}

export function effectProblems(
  effects: readonly ObservedEffect[],
  before: unknown,
  after: unknown,
  expected: ExpectedEffect | undefined,
): string[] {
  const problems: string[] = []
  if (expected === undefined) return ["no expected effect"]
  if (effects.length !== 1) return [`recorded ${effects.length} provider effects, not exactly one`]
  const actual = effects[0]!
  if (actual.operation !== expected.operation) {
    problems.push(`operation ${JSON.stringify(actual.operation)} != ${JSON.stringify(expected.operation)}`)
  }
  const account = actual.account ?? "default"
  if (account !== expected.account) problems.push(`account ${JSON.stringify(account)} != ${JSON.stringify(expected.account)}`)
  if (actual.target !== expected.target) problems.push(`target ${JSON.stringify(actual.target)} != ${JSON.stringify(expected.target)}`)
  problems.push(...stateProblems(before, after, expected))
  return problems
}
