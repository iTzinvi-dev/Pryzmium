import crypto from 'crypto';
import type { AgentActivityRunDoc, AgentActivityStep } from '../../types/agent.ts';

const MAX_STORED_RUNS = 250;
const TEMPORARY_RUN_TTL_MS = 15 * 60 * 1000;
const MAX_STEPS_PER_RUN = 32;

const liveRunsStore = new Map<string, AgentActivityRunDoc>();

function pruneExpiredRuns(): void {
  const now = Date.now();
  for (const [runId, run] of liveRunsStore.entries()) {
    if (run.expiresAtMs <= now) {
      liveRunsStore.delete(runId);
    }
  }
  while (liveRunsStore.size > MAX_STORED_RUNS) {
    const oldestKey = liveRunsStore.keys().next().value;
    if (!oldestKey) break;
    liveRunsStore.delete(oldestKey);
  }
}

export function createTemporaryActivityRun(params: {
  uid: string;
  chatId?: string;
  requestedModelId: string;
  runId?: string;
}): AgentActivityRunDoc {
  pruneExpiredRuns();
  const now = Date.now();
  const cleanId =
    params.runId && /^[a-zA-Z0-9_-]{6,80}$/.test(params.runId)
      ? params.runId
      : `run_${crypto.randomBytes(8).toString('hex')}`;

  const doc: AgentActivityRunDoc = {
    runId: cleanId,
    uid: params.uid,
    chatId: params.chatId || 'active',
    status: 'running',
    requestedModelId: params.requestedModelId,
    steps: [],
    startedAtMs: now,
    updatedAtMs: now,
    expiresAtMs: now + TEMPORARY_RUN_TTL_MS
  };

  liveRunsStore.set(cleanId, doc);
  return doc;
}

export function upsertActivityRunStep(
  runId: string,
  step: AgentActivityStep,
  activeModelId?: string
): AgentActivityRunDoc | null {
  const run = liveRunsStore.get(runId);
  if (!run) return null;

  const sanitizedStep: AgentActivityStep = {
    id: step.id.slice(0, 64),
    phase: step.phase,
    status: step.status,
    title: step.title.slice(0, 140),
    ...(step.detail ? { detail: step.detail.slice(0, 280) } : {}),
    ...(step.provider ? { provider: step.provider } : {}),
    ...(step.model ? { model: step.model.slice(0, 120) } : {}),
    ...(step.thinkingExcerpt ? { thinkingExcerpt: step.thinkingExcerpt.slice(0, 1400) } : {}),
    ...(typeof step.durationMs === 'number' && Number.isFinite(step.durationMs)
      ? { durationMs: Math.max(0, Math.round(step.durationMs)) }
      : {}),
    timestampMs: step.timestampMs || Date.now()
  };

  const existingIdx = run.steps.findIndex((s) => s.id === sanitizedStep.id);
  if (existingIdx >= 0) {
    run.steps[existingIdx] = {
      ...run.steps[existingIdx],
      ...sanitizedStep
    };
  } else if (run.steps.length < MAX_STEPS_PER_RUN) {
    run.steps.push(sanitizedStep);
  }

  if (activeModelId) {
    run.activeModelId = activeModelId.slice(0, 120);
  }
  if (sanitizedStep.thinkingExcerpt) {
    run.thinkingSummary = sanitizedStep.thinkingExcerpt;
  }
  run.updatedAtMs = Date.now();
  return run;
}

export function finalizeTemporaryActivityRun(
  runId: string,
  status: 'completed' | 'error' | 'stopped',
  extras?: { activeModelId?: string; thinkingSummary?: string }
): AgentActivityRunDoc | null {
  const run = liveRunsStore.get(runId);
  if (!run) return null;
  run.status = status;
  if (extras?.activeModelId) {
    run.activeModelId = extras.activeModelId.slice(0, 120);
  }
  if (extras?.thinkingSummary) {
    run.thinkingSummary = extras.thinkingSummary.slice(0, 3200);
  }
  run.updatedAtMs = Date.now();
  run.expiresAtMs = Date.now() + TEMPORARY_RUN_TTL_MS;
  return run;
}

export function getTemporaryActivityRunForUser(
  runId: string,
  uid: string
): AgentActivityRunDoc | null {
  pruneExpiredRuns();
  const run = liveRunsStore.get(runId);
  if (!run || run.uid !== uid) {
    return null;
  }
  return run;
}

export function listTemporaryActivityRunsForChat(
  chatId: string,
  uid: string
): AgentActivityRunDoc[] {
  pruneExpiredRuns();
  const matches: AgentActivityRunDoc[] = [];
  for (const run of liveRunsStore.values()) {
    if (run.uid === uid && run.chatId === chatId) {
      matches.push(run);
    }
  }
  matches.sort((a, b) => a.startedAtMs - b.startedAtMs);
  return matches.slice(-20);
}
