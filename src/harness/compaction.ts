import type { AgentConversationMessage } from '../lib/models/registry.ts';
import {
  compressConversationContext,
  isCodingContextDomain
} from '../server/orchestrator/contextCompressor.ts';
import type { TaskDomain } from '../types/agent.ts';

export interface HarnessCompressionResult {
  messages: AgentConversationMessage[];
  compressedTurnsCount: number;
  savedChars: number;
  summary?: string;
}

const TOOL_RESULT_SOFT_LIMIT = 3500;
const CODING_TOOL_RESULT_LIMIT = 8000;
const CONTEXT_CHAR_BUDGET = 22_000;
const CODING_CONTEXT_CHAR_BUDGET = 36_000;

export function pruneToolResult(content: string, maxChars = TOOL_RESULT_SOFT_LIMIT): string {
  if (content.length <= maxChars) return content;
  return `${content.slice(0, maxChars)}\n… [tool output pruned for context safety]`;
}

export function compactHarnessMessages(
  messages: AgentConversationMessage[],
  options?: { keepRecentTurns?: number; domain?: TaskDomain }
): HarnessCompressionResult {
  const codingContext = isCodingContextDomain(options?.domain);
  const toolLimit = codingContext ? CODING_TOOL_RESULT_LIMIT : TOOL_RESULT_SOFT_LIMIT;
  const pruned = messages.map((message) => {
    if (message.role !== 'tool') return message;
    return { ...message, content: pruneToolResult(message.content, toolLimit) };
  });

  const totalChars = pruned.reduce((sum, message) => sum + message.content.length, 0);
  const keepRecentTurns = options?.keepRecentTurns ?? (codingContext ? 10 : 8);
  const charBudget = codingContext ? CODING_CONTEXT_CHAR_BUDGET : CONTEXT_CHAR_BUDGET;
  if (pruned.length <= keepRecentTurns && totalChars <= charBudget) {
    return {
      messages: pruned,
      compressedTurnsCount: 0,
      savedChars: 0
    };
  }

  const compressed = compressConversationContext(pruned, {
    keepRecentTurns,
    maxOlderSummaryChars: 2200,
    maxRecentToolChars: toolLimit,
    domain: options?.domain
  });

  const preservedCommands = pruned
    .filter((message) => message.role === 'assistant' || message.role === 'tool')
    .map((message) => message.content)
    .filter((content) => /\[Invoking tool\(s\):|npm test|exitCode|ROLE_MISMATCH|VERDICT:/.test(content))
    .slice(-6)
    .map((content) => content.replace(/\s+/g, ' ').slice(0, 220));

  if (preservedCommands.length > 0) {
    compressed.messages.unshift({
      role: 'assistant',
      content: `[Preserved commands and dead ends]\n${preservedCommands.join('\n')}`
    });
  }

  const summaryMessage = compressed.messages.find((message) =>
    message.content.startsWith('[Earlier Context Summary') ||
    message.content.startsWith('[Preserved commands and dead ends]')
  );

  return {
    messages: compressed.messages,
    compressedTurnsCount: compressed.compressedTurnsCount,
    savedChars: compressed.savedChars,
    summary: summaryMessage?.content
  };
}
