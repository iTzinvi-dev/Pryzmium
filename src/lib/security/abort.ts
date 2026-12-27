import { AsyncLocalStorage } from 'node:async_hooks';

const abortSignalStore = new AsyncLocalStorage<AbortSignal>();

export function runWithAbortSignal<T>(signal: AbortSignal | undefined, fn: () => Promise<T>): Promise<T> {
  if (!signal) return fn();
  return abortSignalStore.run(signal, fn);
}

export function getActiveAbortSignal(): AbortSignal | undefined {
  return abortSignalStore.getStore();
}

export function throwIfAborted(signal?: AbortSignal, message = 'Request aborted'): void {
  if (!signal?.aborted) return;
  const error = new Error(message);
  error.name = 'AbortError';
  throw error;
}

export function mergeAbortSignals(
  signals: Array<AbortSignal | undefined | null>
): AbortSignal | undefined {
  const active = signals.filter((signal): signal is AbortSignal => Boolean(signal));
  if (active.length === 0) return undefined;
  if (active.length === 1) return active[0];
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any(active);
  }

  const controller = new AbortController();
  const onAbort = (signal: AbortSignal) => {
    if (!controller.signal.aborted) {
      controller.abort(signal.reason);
    }
  };
  for (const signal of active) {
    if (signal.aborted) {
      onAbort(signal);
      break;
    }
    signal.addEventListener('abort', () => onAbort(signal), { once: true });
  }
  return controller.signal;
}

export function abortableFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
  signal?: AbortSignal
): Promise<Response> {
  const merged = mergeAbortSignals([init?.signal ?? undefined, signal, abortSignalStore.getStore()]);
  return fetch(input, merged ? { ...(init || {}), signal: merged } : init);
}
