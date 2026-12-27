import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where
} from 'firebase/firestore';
import type { AgentActivityRunDoc, AgentActivityStep } from '../../types/agent.ts';
import {
  auth,
  db,
  getFirebaseIdToken,
  handleFirestoreError,
  isFirebaseConfigured,
  OperationType
} from './client.ts';

const LOCAL_ACTIVITY_STORAGE_PREFIX = 'pryzmium_temp_activity_runs_v1_';
const TEMPORARY_MEMORY_TTL_MS = 30 * 60 * 1000;
const MAX_LOCAL_RUNS_PER_CHAT = 20;
const MAX_STEPS_SERIALIZED_CHARS = 11_500;
const MAX_THINKING_SUMMARY_CHARS = 3_800;
const MAX_TOOL_TRACE_SUMMARY_CHARS = 4_000;

export const ACTIVITY_TRACE_LINE_PREFIX = '__pryzm_activity_v1__:';

const ENABLE_DIRECT_FIRESTORE_ACTIVITY_SUBCOLLECTION =
  import.meta.env.VITE_ENABLE_FIRESTORE_ACTIVITY_RUNS !== 'false';

let firestoreActivityWritesDisabled = !ENABLE_DIRECT_FIRESTORE_ACTIVITY_SUBCOLLECTION;
const createdFirestoreRunIds = new Set<string>();
const finalizedFirestoreRunIds = new Set<string>();
const MAX_TRACKED_FIRESTORE_RUN_IDS = 200;

function rememberBoundedRunId(target: Set<string>, runKey: string): void {
  target.add(runKey);
  if (target.size <= MAX_TRACKED_FIRESTORE_RUN_IDS) return;
  const oldest = target.values().next().value;
  if (oldest) target.delete(oldest);
}
const runWriteQueues = new Map<string, Promise<boolean>>();

function isSafeDocId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= 128 && /^[a-zA-Z0-9_-]+$/.test(id);
}

function sanitizeStepsForPersistence(steps: AgentActivityStep[]): AgentActivityStep[] {
  return steps.slice(-24).map((step) => ({
    id: String(step.id || 'step').slice(0, 64),
    phase: step.phase,
    status: step.status,
    title: String(step.title || 'Processing').slice(0, 140),
    ...(step.detail ? { detail: String(step.detail).slice(0, 260) } : {}),
    ...(step.provider ? { provider: step.provider } : {}),
    ...(step.model ? { model: String(step.model).slice(0, 120) } : {}),
    ...(step.thinkingExcerpt ? { thinkingExcerpt: String(step.thinkingExcerpt).slice(0, 1200) } : {}),
    ...(typeof step.durationMs === 'number' && Number.isFinite(step.durationMs)
      ? { durationMs: Math.max(0, Math.round(step.durationMs)) }
      : {}),
    timestampMs: Number(step.timestampMs || Date.now())
  }));
}

export function serializeActivityStepsCompact(steps: AgentActivityStep[]): string {
  const sanitized = sanitizeStepsForPersistence(steps);
  let serialized = JSON.stringify(sanitized);
  if (serialized.length <= MAX_STEPS_SERIALIZED_CHARS) {
    return serialized;
  }
  const withoutExcerpts = sanitized.map(({ thinkingExcerpt: _omit, ...rest }) => rest);
  serialized = JSON.stringify(withoutExcerpts);
  if (serialized.length <= MAX_STEPS_SERIALIZED_CHARS) {
    return serialized;
  }
  return JSON.stringify(withoutExcerpts.slice(-10)).slice(0, MAX_STEPS_SERIALIZED_CHARS);
}

export function parseActivityStepsCompact(raw: unknown): AgentActivityStep[] {
  if (Array.isArray(raw)) {
    return sanitizeStepsForPersistence(raw as AgentActivityStep[]);
  }
  if (typeof raw !== 'string' || !raw.trim()) {
    return [];
  }
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return sanitizeStepsForPersistence(parsed as AgentActivityStep[]);
    }
    return [];
  } catch {
    return [];
  }
}

interface EmbeddedActivityEnvelope {
  s: AgentActivityStep[];
  t?: string;
}

export function encodeActivityIntoToolTraceSummary(
  existingToolTraceSummary: string | undefined,
  steps: AgentActivityStep[],
  thinkingSummary?: string
): string | undefined {
  const cleanExisting = (existingToolTraceSummary || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith(ACTIVITY_TRACE_LINE_PREFIX))
    .join('\n')
    .slice(0, 2200);

  const sanitizedSteps = sanitizeStepsForPersistence(steps);
  const trimmedThinking = thinkingSummary?.trim() || '';

  if (sanitizedSteps.length === 0 && !trimmedThinking) {
    return cleanExisting || undefined;
  }

  const budget =
    MAX_TOOL_TRACE_SUMMARY_CHARS -
    (cleanExisting ? cleanExisting.length + 1 : 0) -
    ACTIVITY_TRACE_LINE_PREFIX.length;

  if (budget < 80) {
    return cleanExisting || undefined;
  }

  const attempts: EmbeddedActivityEnvelope[] = [
    {
      s: sanitizedSteps.map(({ thinkingExcerpt: _omit, ...rest }) => rest),
      ...(trimmedThinking ? { t: trimmedThinking.slice(0, 1400) } : {})
    },
    {
      s: sanitizedSteps.map(({ thinkingExcerpt: _omit, detail: _d, ...rest }) => rest),
      ...(trimmedThinking ? { t: trimmedThinking.slice(0, 800) } : {})
    },
    {
      s: sanitizedSteps.slice(-8).map(({ thinkingExcerpt: _omit, detail: _d, ...rest }) => rest)
    }
  ];

  for (const candidate of attempts) {
    const encoded = JSON.stringify(candidate);
    if (encoded.length <= budget) {
      const line = `${ACTIVITY_TRACE_LINE_PREFIX}${encoded}`;
      return cleanExisting ? `${cleanExisting}\n${line}` : line;
    }
  }

  return cleanExisting || undefined;
}

export function extractActivityFromToolTraceSummary(toolTraceSummary: string | undefined): {
  steps: AgentActivityStep[];
  thinkingSummary?: string;
  cleanToolTraceSummary?: string;
} {
  if (!toolTraceSummary || !toolTraceSummary.trim()) {
    return { steps: [] };
  }

  const toolLines: string[] = [];
  let steps: AgentActivityStep[] = [];
  let thinkingSummary: string | undefined;

  for (const rawLine of toolTraceSummary.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith(ACTIVITY_TRACE_LINE_PREFIX)) {
      const jsonPart = line.slice(ACTIVITY_TRACE_LINE_PREFIX.length);
      try {
        const parsed = JSON.parse(jsonPart) as EmbeddedActivityEnvelope;
        if (Array.isArray(parsed.s)) {
          steps = sanitizeStepsForPersistence(parsed.s);
        }
        if (typeof parsed.t === 'string' && parsed.t.trim()) {
          thinkingSummary = parsed.t.trim();
        }
      } catch {
        continue;
      }
    } else {
      toolLines.push(line);
    }
  }

  return {
    steps,
    ...(thinkingSummary ? { thinkingSummary } : {}),
    ...(toolLines.length > 0 ? { cleanToolTraceSummary: toolLines.join('\n') } : {})
  };
}

export function loadLocalTemporaryActivityRuns(chatId: string): AgentActivityRunDoc[] {
  if (!chatId) return [];
  try {
    const raw = localStorage.getItem(`${LOCAL_ACTIVITY_STORAGE_PREFIX}${chatId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as AgentActivityRunDoc[];
    if (!Array.isArray(parsed)) return [];
    const now = Date.now();
    const active = parsed.filter((run) => run && run.runId && Number(run.expiresAtMs || 0) > now);
    if (active.length !== parsed.length) {
      localStorage.setItem(`${LOCAL_ACTIVITY_STORAGE_PREFIX}${chatId}`, JSON.stringify(active));
    }
    return active;
  } catch {
    return [];
  }
}

export function saveLocalTemporaryActivityRun(run: AgentActivityRunDoc): void {
  if (!run.chatId || !run.runId) return;
  try {
    const existing = loadLocalTemporaryActivityRuns(run.chatId);
    const filtered = existing.filter((item) => item.runId !== run.runId);
    const next = [...filtered, run].slice(-MAX_LOCAL_RUNS_PER_CHAT);
    localStorage.setItem(`${LOCAL_ACTIVITY_STORAGE_PREFIX}${run.chatId}`, JSON.stringify(next));
  } catch {
    return;
  }
}

export function clearLocalTemporaryActivityRuns(chatId: string): void {
  if (!chatId) return;
  try {
    localStorage.removeItem(`${LOCAL_ACTIVITY_STORAGE_PREFIX}${chatId}`);
  } catch {
    return;
  }
}

export async function syncTemporaryActivityRunToFirebase(params: {
  uid: string;
  chatId: string;
  run: AgentActivityRunDoc;
  isLocalOnlySession: boolean;
}): Promise<boolean> {
  const { uid, chatId, run, isLocalOnlySession } = params;
  const boundedRun: AgentActivityRunDoc = {
    ...run,
    steps: sanitizeStepsForPersistence(run.steps),
    ...(run.thinkingSummary
      ? { thinkingSummary: run.thinkingSummary.slice(0, MAX_THINKING_SUMMARY_CHARS) }
      : {}),
    updatedAtMs: Date.now(),
    expiresAtMs: run.expiresAtMs || Date.now() + TEMPORARY_MEMORY_TTL_MS
  };

  saveLocalTemporaryActivityRun(boundedRun);

  if (
    isLocalOnlySession ||
    firestoreActivityWritesDisabled ||
    !isFirebaseConfigured ||
    !auth?.currentUser ||
    auth.currentUser.uid !== uid ||
    !isSafeDocId(uid) ||
    !isSafeDocId(chatId) ||
    !isSafeDocId(boundedRun.runId)
  ) {
    return false;
  }

  const runKey = `${uid}/${chatId}/${boundedRun.runId}`;
  const docPath = `users/${uid}/chats/${chatId}/activityRuns/${boundedRun.runId}`;
  const runDocRef = doc(db, 'users', uid, 'chats', chatId, 'activityRuns', boundedRun.runId);

  const previousWrite = runWriteQueues.get(runKey) || Promise.resolve(true);
  const nextWrite = previousWrite
    .catch(() => false)
    .then(async (): Promise<boolean> => {
      if (firestoreActivityWritesDisabled || finalizedFirestoreRunIds.has(runKey)) {
        return false;
      }

      try {
        const mutableFields: Record<string, unknown> = {
          status: boundedRun.status,
          stepsJson: serializeActivityStepsCompact(boundedRun.steps),
          updatedAtMs: Math.max(boundedRun.updatedAtMs, boundedRun.startedAtMs),
          expiresAtMs: Math.max(boundedRun.expiresAtMs, boundedRun.startedAtMs + 60_000),
          updatedAt: serverTimestamp()
        };

        if (boundedRun.messageId && isSafeDocId(boundedRun.messageId)) {
          mutableFields.messageId = boundedRun.messageId;
        }
        if (boundedRun.activeModelId) {
          mutableFields.activeModelId = boundedRun.activeModelId.slice(0, 120);
        }
        if (boundedRun.thinkingSummary) {
          mutableFields.thinkingSummary = boundedRun.thinkingSummary.slice(0, MAX_THINKING_SUMMARY_CHARS);
        }

        if (createdFirestoreRunIds.has(runKey)) {
          await updateDoc(runDocRef, mutableFields);
        } else {
          await setDoc(runDocRef, {
            runId: boundedRun.runId,
            uid,
            chatId,
            requestedModelId: boundedRun.requestedModelId.slice(0, 120),
            startedAtMs: boundedRun.startedAtMs,
            createdAt: serverTimestamp(),
            ...mutableFields
          });
          rememberBoundedRunId(createdFirestoreRunIds, runKey);
        }

        if (boundedRun.status !== 'running') {
          rememberBoundedRunId(finalizedFirestoreRunIds, runKey);
        }
        return true;
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (/permission|insufficient/i.test(errMsg)) {
          firestoreActivityWritesDisabled = true;
          return false;
        }
        handleFirestoreError(err, OperationType.WRITE, docPath);
        return false;
      }
    });

  runWriteQueues.set(runKey, nextWrite);
  if (boundedRun.status !== 'running') {
    void nextWrite.finally(() => {
      if (runWriteQueues.get(runKey) === nextWrite) {
        runWriteQueues.delete(runKey);
      }
    });
  }
  return nextWrite;
}

function mergeRunsById(
  localRuns: AgentActivityRunDoc[],
  incomingRuns: AgentActivityRunDoc[]
): AgentActivityRunDoc[] {
  const merged = new Map<string, AgentActivityRunDoc>();
  for (const item of localRuns) {
    merged.set(item.runId, item);
  }
  for (const item of incomingRuns) {
    const prev = merged.get(item.runId);
    if (!prev || item.updatedAtMs >= prev.updatedAtMs) {
      merged.set(item.runId, item);
    }
  }
  return Array.from(merged.values()).sort((a, b) => a.startedAtMs - b.startedAtMs);
}

export function subscribeChatTemporaryActivityRuns(params: {
  uid: string;
  chatId: string;
  isLocalOnlySession: boolean;
  onRunsUpdated: (runs: AgentActivityRunDoc[]) => void;
}): () => void {
  const { uid, chatId, isLocalOnlySession, onRunsUpdated } = params;
  const localRuns = loadLocalTemporaryActivityRuns(chatId);
  onRunsUpdated(localRuns);

  let cancelled = false;

  if (isSafeDocId(chatId)) {
    void (async () => {
      try {
        const idToken = await getFirebaseIdToken();
        const headers: Record<string, string> = {};
        if (idToken) {
          headers['X-Firebase-Id-Token'] = idToken;
        }
        const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/runs`, {
          credentials: 'same-origin',
          headers
        });
        if (!res.ok || cancelled) return;
        const data = (await res.json().catch(() => ({}))) as { runs?: AgentActivityRunDoc[] };
        if (Array.isArray(data.runs) && data.runs.length > 0 && !cancelled) {
          onRunsUpdated(mergeRunsById(loadLocalTemporaryActivityRuns(chatId), data.runs));
        }
      } catch {
        return;
      }
    })();
  }

  if (
    isLocalOnlySession ||
    firestoreActivityWritesDisabled ||
    !isFirebaseConfigured ||
    !auth?.currentUser ||
    auth.currentUser.uid !== uid ||
    !isSafeDocId(uid) ||
    !isSafeDocId(chatId)
  ) {
    return () => {
      cancelled = true;
    };
  }

  const colPath = `users/${uid}/chats/${chatId}/activityRuns`;
  try {
    const runsQuery = query(
      collection(db, 'users', uid, 'chats', chatId, 'activityRuns'),
      where('uid', '==', uid)
    );

    const unsub = onSnapshot(
      runsQuery,
      (snapshot) => {
        if (cancelled) return;
        const now = Date.now();
        const remoteRuns: AgentActivityRunDoc[] = [];

        for (const docSnap of snapshot.docs) {
          const data = docSnap.data();
          const expiresAtMs = Number(data.expiresAtMs || 0);
          if (expiresAtMs > 0 && expiresAtMs <= now) {
            void deleteDoc(docSnap.ref).catch(() => void 0);
            continue;
          }

          const snapRunId = String(data.runId || docSnap.id);
          const snapRunKey = `${uid}/${chatId}/${snapRunId}`;
          const snapStatus =
            data.status === 'running' ||
            data.status === 'completed' ||
            data.status === 'error' ||
            data.status === 'stopped'
              ? data.status
              : 'completed';
          rememberBoundedRunId(createdFirestoreRunIds, snapRunKey);
          if (snapStatus !== 'running') {
            rememberBoundedRunId(finalizedFirestoreRunIds, snapRunKey);
          }
          remoteRuns.push({
            runId: snapRunId,
            uid: String(data.uid || uid),
            chatId: String(data.chatId || chatId),
            ...(typeof data.messageId === 'string' && data.messageId
              ? { messageId: data.messageId }
              : {}),
            status: snapStatus,
            requestedModelId: String(data.requestedModelId || ''),
            ...(typeof data.activeModelId === 'string' && data.activeModelId
              ? { activeModelId: data.activeModelId }
              : {}),
            steps: parseActivityStepsCompact(data.stepsJson),
            ...(typeof data.thinkingSummary === 'string' && data.thinkingSummary
              ? { thinkingSummary: data.thinkingSummary }
              : {}),
            startedAtMs: Number(data.startedAtMs || now),
            updatedAtMs: Number(data.updatedAtMs || now),
            expiresAtMs: expiresAtMs || now + TEMPORARY_MEMORY_TTL_MS
          });
        }

        onRunsUpdated(mergeRunsById(loadLocalTemporaryActivityRuns(chatId), remoteRuns));
      },
      (err) => {
        const errMsg = err instanceof Error ? err.message : String(err);
        if (/permission|insufficient/i.test(errMsg)) {
          firestoreActivityWritesDisabled = true;
          return;
        }
        handleFirestoreError(err, OperationType.LIST, colPath);
      }
    );

    return () => {
      cancelled = true;
      unsub();
    };
  } catch {
    return () => {
      cancelled = true;
    };
  }
}
