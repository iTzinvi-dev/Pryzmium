import type { AgentConversationMessage } from '../../lib/models/registry.ts';
import type { TaskDomain } from '../../types/agent.ts';

export function isCodingContextDomain(domain?: TaskDomain): boolean {
  return domain === 'coding_backend' || domain === 'ui_design_frontend';
}

export interface CompressionResult {
  messages: AgentConversationMessage[];
  compressedTurnsCount: number;
  originalChars: number;
  compressedChars: number;
  savedChars: number;
}

function stripRedundantToolPayloads(content: string, maxChars: number): string {
  const cleaned = content
    .replace(/<untrusted_tool_data[^>]*>[\s\S]*?<\/untrusted_tool_data>/gi, '[tool output omitted]')
    .replace(/\[Invoking tool\(s\):[^\]]+\]/gi, '[tool invoked]')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars)}…`;
}

export function compressConversationContext(
  messages: AgentConversationMessage[],
  options?: {
    keepRecentTurns?: number;
    maxOlderSummaryChars?: number;
    maxRecentToolChars?: number;
    domain?: TaskDomain;
  }
): CompressionResult {
  const codingContext = isCodingContextDomain(options?.domain);
  const keepRecentTurns = options?.keepRecentTurns ?? (codingContext ? 10 : 6);
  const maxOlderSummaryChars = options?.maxOlderSummaryChars ?? 1600;
  const maxRecentToolChars = options?.maxRecentToolChars ?? (codingContext ? 8000 : 3200);
  const uncompressedCharBudget = codingContext ? 32_000 : 16_000;

  const originalChars = messages.reduce((sum, m) => sum + (m.content?.length || 0), 0);

  if (messages.length <= keepRecentTurns && originalChars <= uncompressedCharBudget) {
    return {
      messages,
      compressedTurnsCount: 0,
      originalChars,
      compressedChars: originalChars,
      savedChars: 0
    };
  }

  const splitIdx = Math.max(0, messages.length - keepRecentTurns);
  const olderMessages = messages.slice(0, splitIdx);
  const recentMessages = messages.slice(splitIdx).map((m) => {
    if (m.role === 'tool' && m.content.length > maxRecentToolChars) {
      return {
        ...m,
        content: `${m.content.slice(0, maxRecentToolChars)}… [trimmed for cross-gateway TPM efficiency]`
      };
    }
    return m;
  });

  const compactedMessages: AgentConversationMessage[] = [];
  if (olderMessages.length > 0) {
    const summaryLines: string[] = [];
    for (const msg of olderMessages) {
      if (msg.role === 'tool') continue;
      const roleLabel = msg.role === 'assistant' ? 'Assistant' : 'User';
      const concise = stripRedundantToolPayloads(msg.content || '', 240);
      if (concise) {
        summaryLines.push(`${roleLabel}: ${concise}`);
      }
    }

    const joinedSummary = summaryLines.join('\n').slice(0, maxOlderSummaryChars);
    if (joinedSummary) {
      compactedMessages.push({
        role: 'assistant',
        content: `[Earlier Context Summary (${olderMessages.length} turns compressed)]:\n${joinedSummary}`
      });
    }
  }

  const finalMessages = [...compactedMessages, ...recentMessages];
  const compressedChars = finalMessages.reduce((sum, m) => sum + (m.content?.length || 0), 0);

  return {
    messages: finalMessages,
    compressedTurnsCount: olderMessages.length,
    originalChars,
    compressedChars,
    savedChars: Math.max(0, originalChars - compressedChars)
  };
}
