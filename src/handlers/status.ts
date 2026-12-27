import { NO_ACCOUNTS, redactReason, STATUS_SCHEMA, statusAnswer } from "@we-the-rebel-alliance/plugin-contract/accounts"
import type { Manifest } from "@we-the-rebel-alliance/plugin-contract/manifest"
import type { MethodHandler } from "@we-the-rebel-alliance/plugin-contract/register"
import { unguarded } from "./unguarded.js"

const EMPTY = { type: "object", properties: {}, additionalProperties: false }

interface StatusParts {
  readonly manifest: Manifest
  readonly version: string
  readonly hostVersion: string
  readonly report: (unguardedAgents: readonly string[], extraProblems?: readonly string[]) => Promise<{ readonly problems: readonly string[]; readonly nextStep: string }>
}

export function statusHandler(parts: StatusParts): MethodHandler {
  return {
    description: "Read PsychoEngine's connection state, host support, account-free status and next step. Takes no input. Use for a quick readiness check; use report for binary, doctor, browser and WebGPU diagnostics.",
    input: EMPTY,
    output: STATUS_SCHEMA,
    async run(_input, call) {
      const agents = await unguarded(call)
      const report = await parts.report(agents.agents, agents.problem === undefined ? [] : [agents.problem])
      const answer = statusAnswer({
        manifest: parts.manifest,
        version: parts.version,
        hostVersion: parts.hostVersion,
        accounts: NO_ACCOUNTS,
        problems: report.problems,
        unguardedAgents: agents.result,
      })
      const nextStep =
        report.nextStep === "Nothing to do."
          ? report.problems.length > 0
            ? redactReason(report.problems[0]!)
            : null
          : redactReason(report.nextStep)
      return { ...answer, nextStep }
    },
  }
}
