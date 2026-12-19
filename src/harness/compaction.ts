import type { AgentConversationMessage } from '../lib/models/registry.ts';
import { compressConversationContext } from '../server/orchestrator/contextCompressor.ts';

export interface HarnessCompressionResult {
  messages: AgentConversationMessage[];
  compressedTurnsCount: number;
  savedChars: number;
  summary?: string;
}

const TOOL_RESULT_SOFT_LIMIT = 3500;
const CONTEXT_CHAR_BUDGET = 22_000;

export function pruneToolResult(content: string, maxChars = TOOL_RESULT_SOFT_LIMIT): string {
  if (content.length <= maxChars) return content;
  return `${content.slice(0, maxChars)}\n… [tool output pruned for context safety]`;
}

export function compactHarnessMessages(
  messages: AgentConversationMessage[],
  options?: { keepRecentTurns?: number }
): HarnessCompressionResult {
  const pruned = messages.map((message) => {
    if (message.role !== 'tool') return message;
    return { ...message, content: pruneToolResult(message.content) };
  });

  const totalChars = pruned.reduce((sum, message) => sum + message.content.length, 0);
  if (pruned.length <= 8 && totalChars <= CONTEXT_CHAR_BUDGET) {
    return {
      messages: pruned,
      compressedTurnsCount: 0,
      savedChars: 0
    };
  }

  const compressed = compressConversationContext(pruned, {
    keepRecentTurns: options?.keepRecentTurns ?? 8,
    maxOlderSummaryChars: 2200,
    maxRecentToolChars: TOOL_RESULT_SOFT_LIMIT
  });

  const summaryMessage = compressed.messages.find((message) =>
    message.content.startsWith('[Earlier Context Summary')
  );

  return {
    messages: compressed.messages,
    compressedTurnsCount: compressed.compressedTurnsCount,
    savedChars: compressed.savedChars,
    summary: summaryMessage?.content
  };
}
