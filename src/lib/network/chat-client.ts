import { z } from 'zod';
import { ChatErrorState } from '../../components/ChatErrorBanner.tsx';
import type { AgentActivityStep } from '../../types/agent.ts';

export const ALLOWED_CONNECTOR_IDS = [
  'gmail',
  'calendar',
  'drive',
  'docs',
  'tasks',
  'sheets',
  'keep',
  'contacts',
  'youtube',
  'github',
  'notion',
  'slack',
  'outlook',
  'code',
  'system',
  'search',
  'maps',
  'notes'
] as const;

export const ChatHistoryMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z
    .string()
    .trim()
    .min(1, 'History message content cannot be empty.')
    .max(8000, 'History message content exceeds 8,000 characters.')
});

export const ChatRequestPayloadSchema = z.object({
  uid: z
    .string()
    .trim()
    .min(3, 'User ID (uid) must be at least 3 characters.')
    .max(128, 'User ID (uid) cannot exceed 128 characters.')
    .regex(/^[a-zA-Z0-9_.:@-]+$/, 'User ID (uid) contains invalid characters.'),
  modelId: z
    .string()
    .trim()
    .min(3, 'Model ID must be at least 3 characters.')
    .max(160, 'Model ID cannot exceed 160 characters.'),
  message: z
    .string()
    .trim()
    .min(1, 'Prompt message cannot be empty.')
    .max(16000, 'Prompt message cannot exceed 16,000 characters.'),
  history: z
    .array(ChatHistoryMessageSchema)
    .max(10, 'Conversation history window cannot exceed 10 messages.'),
  connectedProviders: z
    .array(z.enum(ALLOWED_CONNECTOR_IDS))
    .min(1, 'At least one workspace or system connector must be enabled.')
    .max(24, 'Too many connected providers specified.'),
  chatId: z.string().trim().min(1).max(128).optional(),
  runId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{6,80}$/)
    .optional()
});

export type ValidatedChatRequestPayload = z.infer<typeof ChatRequestPayloadSchema>;

export const CHAT_REQUEST_TIMEOUT_MS = 110_000;

export type NetworkFailureKind = 'timeout' | 'offline' | 'dns' | 'unreachable' | 'aborted';

export class ChatNetworkError extends Error {
  readonly failureKind: NetworkFailureKind;
  readonly statusCode: number;
  readonly title: string;
  readonly hint: string;
  readonly diagnosticPreview: string;

  constructor(params: {
    failureKind: NetworkFailureKind;
    statusCode: number;
    title: string;
    message: string;
    hint: string;
    diagnosticPreview: string;
  }) {
    super(params.message);
    this.name = 'ChatNetworkError';
    this.failureKind = params.failureKind;
    this.statusCode = params.statusCode;
    this.title = params.title;
    this.hint = params.hint;
    this.diagnosticPreview = params.diagnosticPreview;
  }
}

export function formatZodValidationBanner(
  issues: z.ZodIssue[],
  modelId: string,
  _rawPayload?: unknown
): ChatErrorState {
  const formattedIssues = issues.map((issue) => issue.message);

  return {
    statusCode: 400,
    category: '4xx',
    failureKind: 'validation',
    title: 'Invalid Request Format (400)',
    message: formattedIssues.join(' | '),
    hint: 'Ensure your user session is active, a valid AI model is selected, and your message is between 1 and 16,000 characters.',
    modelId,
    endpoint: '/api/chat',
    timestamp: new Date().toISOString()
  };
}

function classifyNetworkFailure(
  err: unknown,
  timedOut: boolean,
  userAborted: boolean,
  _endpoint: string,
  _elapsedMs: number
): ChatNetworkError {
  const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  const rawMessage = err instanceof Error ? err.message : String(err || 'Unknown network failure');
  const rawName = err instanceof Error ? err.name : 'Error';
  const normalized = `${rawName} ${rawMessage}`.toLowerCase();

  if (userAborted && !timedOut) {
    return new ChatNetworkError({
      failureKind: 'aborted',
      statusCode: 499,
      title: 'Generation Stopped by User',
      message: 'You cancelled the active request before completion.',
      hint: 'Send a new prompt or click Retry when you are ready.',
      diagnosticPreview: ''
    });
  }

  if (timedOut || rawName === 'TimeoutError' || normalized.includes('timed out') || normalized.includes('timeout')) {
    return new ChatNetworkError({
      failureKind: 'timeout',
      statusCode: 408,
      title: 'Request Timed Out (408)',
      message: 'The request did not receive a response within the timeout window.',
      hint: 'Try switching to a low-latency Flash or Instant model, or retry your request.',
      diagnosticPreview: ''
    });
  }

  if (isBrowserOffline) {
    return new ChatNetworkError({
      failureKind: 'offline',
      statusCode: 0,
      title: 'Browser Network Offline',
      message: 'Your browser reports no active internet connection.',
      hint: 'Reconnect to your network and click Retry to resend your prompt.',
      diagnosticPreview: ''
    });
  }

  const isDnsOrResolutionFailure =
    normalized.includes('err_name_not_resolved') ||
    normalized.includes('enotfound') ||
    normalized.includes('eai_again') ||
    normalized.includes('dns') ||
    normalized.includes('name not resolved');

  if (isDnsOrResolutionFailure) {
    return new ChatNetworkError({
      failureKind: 'dns',
      statusCode: 0,
      title: 'Network Lookup Failure',
      message: 'Hostname lookup failed while attempting to connect to the workspace service.',
      hint: 'Verify your network or DNS configuration and retry.',
      diagnosticPreview: ''
    });
  }

  return new ChatNetworkError({
    failureKind: 'unreachable',
    statusCode: 503,
    title: 'Service Temporarily Unreachable',
    message: 'Could not establish a connection to the workspace service.',
    hint: 'Please check your internet connection and try again.',
    diagnosticPreview: ''
  });
}

export interface ChatFetchResult {
  response: Response;
  rawBody: string;
  elapsedMs: number;
}

export async function fetchChatWithTimeout(params: {
  endpoint: string;
  headers: Record<string, string>;
  payload: ValidatedChatRequestPayload;
  userSignal: AbortSignal;
  timeoutMs?: number;
}): Promise<ChatFetchResult> {
  const { endpoint, headers, payload, userSignal, timeoutMs = CHAT_REQUEST_TIMEOUT_MS } = params;
  const startedAt = Date.now();

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw classifyNetworkFailure(
      new TypeError('Failed to fetch: browser is offline'),
      false,
      false,
      endpoint,
      0
    );
  }

  const requestController = new AbortController();
  let timedOut = false;
  let userAborted = userSignal.aborted;

  const onUserAbort = () => {
    userAborted = true;
    requestController.abort(new DOMException('Request aborted by user', 'AbortError'));
  };

  if (userSignal.aborted) {
    onUserAbort();
  } else {
    userSignal.addEventListener('abort', onUserAbort, { once: true });
  }

  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true;
    requestController.abort(
      new DOMException(`Connection to ${endpoint} timed out after ${timeoutMs}ms`, 'TimeoutError')
    );
  }, timeoutMs);

  const combinedSignal =
    typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal && 'any' in AbortSignal
      ? AbortSignal.any([requestController.signal, AbortSignal.timeout(timeoutMs)])
      : requestController.signal;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      signal: combinedSignal,
      body: JSON.stringify(payload)
    });

    const rawBody = await response.text();
    const elapsedMs = Date.now() - startedAt;

    return {
      response,
      rawBody,
      elapsedMs
    };
  } catch (err) {
    const elapsedMs = Date.now() - startedAt;
    throw classifyNetworkFailure(err, timedOut, userAborted, endpoint, elapsedMs);
  } finally {
    globalThis.clearTimeout(timeoutId);
    userSignal.removeEventListener('abort', onUserAbort);
  }
}

export interface ChatStreamResult {
  ok: boolean;
  status: number;
  data: Record<string, any>;
  headers: Headers;
  elapsedMs: number;
}

export async function streamChatWithActivity(params: {
  endpoint?: string;
  headers: Record<string, string>;
  payload: ValidatedChatRequestPayload;
  userSignal: AbortSignal;
  timeoutMs?: number;
  onRunStarted?: (meta: { runId: string; startedAtMs: number; requestedModelId: string }) => void;
  onActivityStep?: (step: AgentActivityStep, runId: string) => void;
  onGeneratedImage?: (image: {
    imageId: string;
    prompt: string;
    mimeType: string;
    dataUri: string;
  }) => void;
}): Promise<ChatStreamResult> {
  const {
    endpoint = '/api/chat/stream',
    headers,
    payload,
    userSignal,
    timeoutMs = CHAT_REQUEST_TIMEOUT_MS,
    onRunStarted,
    onActivityStep,
    onGeneratedImage
  } = params;
  const startedAt = Date.now();

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw classifyNetworkFailure(
      new TypeError('Failed to fetch: browser is offline'),
      false,
      false,
      endpoint,
      0
    );
  }

  const requestController = new AbortController();
  let timedOut = false;
  let userAborted = userSignal.aborted;

  const onUserAbort = () => {
    userAborted = true;
    requestController.abort(new DOMException('Request aborted by user', 'AbortError'));
  };

  if (userSignal.aborted) {
    onUserAbort();
  } else {
    userSignal.addEventListener('abort', onUserAbort, { once: true });
  }

  const timeoutId = globalThis.setTimeout(() => {
    timedOut = true;
    requestController.abort(
      new DOMException(`Connection to ${endpoint} timed out after ${timeoutMs}ms`, 'TimeoutError')
    );
  }, timeoutMs);

  const combinedSignal =
    typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal && 'any' in AbortSignal
      ? AbortSignal.any([requestController.signal, AbortSignal.timeout(timeoutMs)])
      : requestController.signal;

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        ...headers,
        Accept: 'text/event-stream, application/json'
      },
      signal: combinedSignal,
      body: JSON.stringify(payload)
    });

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (!response.ok || !contentType.includes('text/event-stream') || !response.body) {
      const rawBody = await response.text();
      let parsed: Record<string, any> = {};
      try {
        parsed = rawBody ? (JSON.parse(rawBody) as Record<string, any>) : {};
      } catch {
        parsed = {};
      }
      return {
        ok: response.ok,
        status: response.status,
        data: parsed,
        headers: response.headers,
        elapsedMs: Date.now() - startedAt
      };
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const streamState: {
      finalResult: Record<string, any> | null;
      streamErrorPayload: Record<string, any> | null;
      generatedImages: Array<{
        imageId: string;
        prompt: string;
        mimeType: string;
        dataUri: string;
      }>;
    } = {
      finalResult: null,
      streamErrorPayload: null,
      generatedImages: []
    };

    const rememberGeneratedImage = (raw: Record<string, any>) => {
      const imageId = typeof raw.imageId === 'string' ? raw.imageId : typeof raw.id === 'string' ? raw.id : '';
      const dataUri = typeof raw.dataUri === 'string' ? raw.dataUri : '';
      if (!imageId || !dataUri.startsWith('data:image/')) return;
      if (streamState.generatedImages.some((image) => image.imageId === imageId)) return;
      const image = {
        imageId,
        prompt: String(raw.prompt || 'Generated image'),
        mimeType: String(raw.mimeType || 'image/jpeg'),
        dataUri
      };
      streamState.generatedImages.push(image);
      onGeneratedImage?.(image);
    };

    const processEventBlock = (block: string) => {
      const trimmed = block.trim();
      if (!trimmed || trimmed.startsWith(':')) return;

      let eventName = 'message';
      const dataLines: string[] = [];
      for (const line of trimmed.split('\n')) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trim());
        }
      }
      if (dataLines.length === 0) return;

      let parsed: Record<string, any>;
      try {
        parsed = JSON.parse(dataLines.join('\n')) as Record<string, any>;
      } catch {
        return;
      }

      if (eventName === 'run_started' && typeof parsed.runId === 'string') {
        onRunStarted?.({
          runId: parsed.runId,
          startedAtMs: Number(parsed.startedAtMs || Date.now()),
          requestedModelId: String(parsed.requestedModelId || payload.modelId)
        });
      } else if (eventName === 'activity' && parsed.step) {
        onActivityStep?.(parsed.step as AgentActivityStep, String(parsed.runId || ''));
      } else if (eventName === 'generated_image') {
        rememberGeneratedImage(parsed);
      } else if (eventName === 'result') {
        if (Array.isArray(parsed.generatedImages)) {
          for (const image of parsed.generatedImages) {
            if (image && typeof image === 'object') rememberGeneratedImage(image as Record<string, any>);
          }
        }
        streamState.finalResult = {
          ...parsed,
          generatedImages: streamState.generatedImages
        };
      } else if (eventName === 'error') {
        streamState.streamErrorPayload = parsed;
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() || '';
      for (const block of blocks) {
        processEventBlock(block);
      }
    }
    if (buffer.trim()) {
      processEventBlock(buffer);
    }

    if (streamState.streamErrorPayload) {
      const errStatus = Number(streamState.streamErrorPayload.statusCode || 502);
      return {
        ok: false,
        status: Number.isFinite(errStatus) ? errStatus : 502,
        data: streamState.streamErrorPayload,
        headers: response.headers,
        elapsedMs: Date.now() - startedAt
      };
    }

    if (streamState.finalResult) {
      return {
        ok: true,
        status: 200,
        data: {
          ...streamState.finalResult,
          generatedImages: streamState.generatedImages
        },
        headers: response.headers,
        elapsedMs: Date.now() - startedAt
      };
    }

    if (streamState.generatedImages.length > 0) {
      return {
        ok: true,
        status: 200,
        data: {
          reply: 'Done.',
          generatedImages: streamState.generatedImages
        },
        headers: response.headers,
        elapsedMs: Date.now() - startedAt
      };
    }

    return {
      ok: false,
      status: 502,
      data: {
        title: 'Incomplete Stream Response (502)',
        error: 'The live activity stream ended before returning a final response.',
        hint: 'Retry your prompt or switch models in the Model Selector.'
      },
      headers: response.headers,
      elapsedMs: Date.now() - startedAt
    };
  } catch (err) {
    const elapsedMs = Date.now() - startedAt;
    throw classifyNetworkFailure(err, timedOut, userAborted, endpoint, elapsedMs);
  } finally {
    globalThis.clearTimeout(timeoutId);
    userSignal.removeEventListener('abort', onUserAbort);
  }
}
