import type { AgentConversationMessage } from '../lib/models/registry.ts';
import type { PlanState, SessionEvent, SessionEventType, TodoItem } from './types.ts';

export class SessionLog {
  readonly id: string;
  private readonly events: SessionEvent[] = [];
  private nextSeq = 1;

  constructor(id: string) {
    this.id = id;
  }

  append(type: SessionEventType, payload: Record<string, unknown>): SessionEvent {
    const event: SessionEvent = {
      seq: this.nextSeq,
      type,
      ts: Date.now(),
      payload
    };
    this.nextSeq += 1;
    this.events.push(event);
    return event;
  }

  list(): SessionEvent[] {
    return [...this.events];
  }

  latestTodos(): TodoItem[] {
    for (let i = this.events.length - 1; i >= 0; i -= 1) {
      const event = this.events[i];
      if (event.type === 'todo/write' && Array.isArray(event.payload.todos)) {
        return event.payload.todos as TodoItem[];
      }
    }
    return [];
  }

  latestPlan(): PlanState {
    for (let i = this.events.length - 1; i >= 0; i -= 1) {
      const event = this.events[i];
      if (event.type === 'plan/update') {
        return {
          active: Boolean(event.payload.active),
          summary: typeof event.payload.summary === 'string' ? event.payload.summary : '',
          approved: Boolean(event.payload.approved)
        };
      }
    }
    return { active: false, summary: '', approved: false };
  }

  deriveMessages(): AgentConversationMessage[] {
    const messages: AgentConversationMessage[] = [];
    for (const event of this.events) {
      if (event.type === 'user/message' && typeof event.payload.content === 'string') {
        messages.push({ role: 'user', content: event.payload.content });
      } else if (event.type === 'assistant/message' && typeof event.payload.content === 'string') {
        messages.push({ role: 'assistant', content: event.payload.content });
      } else if (event.type === 'tool/result') {
        messages.push({
          role: 'tool',
          toolName: typeof event.payload.toolName === 'string' ? event.payload.toolName : 'tool',
          content: typeof event.payload.content === 'string' ? event.payload.content : ''
        });
      } else if (event.type === 'compaction' && typeof event.payload.summary === 'string') {
        messages.push({
          role: 'assistant',
          content: `[Compacted earlier context]\n${event.payload.summary}`
        });
      }
    }
    return messages;
  }
}

const sessionLogs = new Map<string, SessionLog>();

export function getOrCreateSessionLog(sessionId: string): SessionLog {
  let log = sessionLogs.get(sessionId);
  if (!log) {
    log = new SessionLog(sessionId);
    sessionLogs.set(sessionId, log);
  }
  return log;
}

export function resetSessionLog(sessionId: string): void {
  sessionLogs.delete(sessionId);
}
