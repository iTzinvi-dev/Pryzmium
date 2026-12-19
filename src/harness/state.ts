import type { PlanState, TodoItem } from './types.ts';

const todosBySession = new Map<string, TodoItem[]>();
const planBySession = new Map<string, PlanState>();

export function getSessionTodos(sessionId: string): TodoItem[] {
  return [...(todosBySession.get(sessionId) || [])];
}

export function setSessionTodos(sessionId: string, todos: TodoItem[]): void {
  todosBySession.set(sessionId, todos.map((item) => ({ ...item })));
}

export function getSessionPlan(sessionId: string): PlanState {
  return planBySession.get(sessionId) || { active: false, summary: '', approved: false };
}

export function setSessionPlan(sessionId: string, plan: PlanState): void {
  planBySession.set(sessionId, { ...plan });
}

export function resetSessionState(sessionId: string): void {
  todosBySession.delete(sessionId);
  planBySession.delete(sessionId);
}
