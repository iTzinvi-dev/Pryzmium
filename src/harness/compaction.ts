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
