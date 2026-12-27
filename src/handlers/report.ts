import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { REPORT_SCHEMA, type Report } from "../report.js"
import { unguarded } from "./unguarded.js"

const EMPTY = { type: "object", properties: {}, additionalProperties: false }

interface ReportParts {
  readonly report: (unguardedAgents: readonly string[], extraProblems?: readonly string[]) => Promise<Report>
}

export function reportHandler(parts: ReportParts): MethodHandler {
  return {
    description: "Read PsychoEngine's full diagnostic report: pinned binary, pe doctor inventory, player and skill readiness, browser and WebGPU status, available tools and next step. Takes no input. Use after status or when setup fails; not for scene or project work.",
    input: EMPTY,
    output: REPORT_SCHEMA,
    async run(_input, call) {
      const agents = await unguarded(call)
      return parts.report(agents.agents, agents.problem === undefined ? [] : [agents.problem])
    },
  }
}
