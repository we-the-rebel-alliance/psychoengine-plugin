import { expect } from "bun:test"
import { evaluate } from "@we-the-rebel-alliance/plugin-contract/access"

type AgentEffect = "allow" | "ask" | "deny"

export type Agents = {
  data: { id: string; permissions: { action: string; resource: string; effect: string }[] }[]
}

export function agentBlocked(agent: Agents["data"][number]): boolean {
  return evaluate(agent.permissions as never, "*", "*") === "deny"
}

export function expectAgentRules(
  agents: Agents,
  expected: Record<string, AgentEffect>,
  options: { readonly requireDenied?: boolean } = {},
) {
  expect(agents.data.length).toBeGreaterThan(0)
  let guarded = 0
  let blocked = 0
  for (const agent of agents.data) {
    const isBlocked = agentBlocked(agent)
    if (isBlocked) blocked += 1
    else guarded += 1
    for (const [action, effect] of Object.entries(expected)) {
      expect(evaluate(agent.permissions as never, action, "*"), `${agent.id} ${action}`).toBe(isBlocked ? "deny" : effect)
    }
  }
  expect(guarded, "at least one agent must allow the plugin's guarded rules").toBeGreaterThan(0)
  if (options.requireDenied === true) expect(blocked, "at least one deny-all agent must retain its denials").toBeGreaterThan(0)
}

const READONLY_AGENT_RULES = {
  "psychoengine_scene_query": "allow",
  "psychoengine_scene_patch": "deny",
  "psychoengine_call": "deny",
} as const satisfies Record<string, AgentEffect>

export function expectReadonlyAgentRules(agents: Agents) {
  expectAgentRules(agents, READONLY_AGENT_RULES, { requireDenied: true })
}
