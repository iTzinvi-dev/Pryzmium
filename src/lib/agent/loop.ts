export type {
  AgentLoopOutput,
  GeneratedAuditEntry,
  PausedActionProposal,
  ToolTraceItem
} from '../../harness/runtime.ts';
export { runHarnessTurn } from '../../harness/runtime.ts';

import { runHarnessTurn, type AgentLoopOutput, type HarnessRunParams } from '../../harness/runtime.ts';

export async function runBoundedAgentLoop(params: HarnessRunParams): Promise<AgentLoopOutput> {
  return runHarnessTurn(params);
}
