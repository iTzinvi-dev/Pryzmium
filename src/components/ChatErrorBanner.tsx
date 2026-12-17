import {
  AlertCircle,
  AlertTriangle,
  Clock,
  RefreshCw,
  ServerCrash,
  ShieldAlert,
  WifiOff,
  X
} from 'lucide-react';

export interface ChatErrorState {
  statusCode: number;
  category: '4xx' | '5xx' | 'network';
  failureKind?: 'timeout' | 'offline' | 'dns' | 'unreachable' | 'aborted' | 'validation' | 'http';
  title: string;
  message: string;
  hint?: string;
  modelId?: string;
  endpoint: string;
  rawBodyPreview?: string;
  timestamp: string;
}

interface ChatErrorBannerProps {
  error: ChatErrorState | null;
  onDismiss: () => void;
  onRetry?: () => void;
}

function resolveStatusGuidance(error: ChatErrorState): {
  codeLabel: string;
  defaultTitle: string;
  defaultHint: string;
} {
  const { statusCode, category, failureKind, hint } = error;

  if (failureKind === 'timeout' || statusCode === 408) {
    return {
      codeLabel: '408 Timeout',
      defaultTitle: 'Request timed out',
      defaultHint:
        hint || 'The model did not respond in time. Try switching models or retry.'
    };
  }

  if (failureKind === 'dns') {
    return {
      codeLabel: 'DNS error',
      defaultTitle: 'Host lookup failed',
      defaultHint:
        hint || 'Could not resolve the server address. Check your network, VPN, or proxy settings.'
    };
  }

  if (failureKind === 'offline') {
    return {
      codeLabel: 'Offline',
      defaultTitle: 'No network connection',
      defaultHint:
        hint || 'Your device appears offline. Reconnect and retry your message.'
    };
  }

  if (category === 'network' || failureKind === 'unreachable' || statusCode === 0) {
    return {
      codeLabel: 'Network',
      defaultTitle: 'Service unreachable',
      defaultHint:
        hint || 'A network interruption prevented your browser from reaching the workspace service.'
    };
  }

  if (failureKind === 'validation') {
    return {
      codeLabel: '400 Validation',
      defaultTitle: 'Invalid request format',
      defaultHint:
        hint || 'Verify your session is active, a model is selected, and your prompt is within the character limit.'
    };
  }

  if (statusCode === 400) {
    return {
      codeLabel: '400 Bad request',
      defaultTitle: 'Invalid chat request',
      defaultHint:
        hint || 'Check that your prompt is non-empty and within the 4,000-character limit.'
    };
  }

  if (statusCode === 401 || statusCode === 403) {
    return {
      codeLabel: `${statusCode} Unauthorized`,
      defaultTitle: 'Session verification failed',
      defaultHint:
        hint || 'Your session expired or could not be verified. Sign out and sign back in.'
    };
  }

  if (statusCode === 429) {
    return {
      codeLabel: '429 Rate limit',
      defaultTitle: 'Quota threshold reached',
      defaultHint:
        hint || 'You reached the rolling 24-hour or per-minute cap for this model. Switch to another model to continue.'
    };
  }

  if (statusCode >= 400 && statusCode < 500) {
    return {
      codeLabel: `${statusCode} Request error`,
      defaultTitle: 'Request rejected',
      defaultHint:
        hint || 'The request could not be processed. Review your input and try again.'
    };
  }

  if (statusCode === 502 || statusCode === 503 || statusCode === 504) {
    return {
      codeLabel: `${statusCode} Unavailable`,
      defaultTitle: 'Model temporarily unavailable',
      defaultHint:
        hint || 'The selected endpoint timed out or is busy. Switch models or retry.'
    };
  }

  if (statusCode >= 500) {
    return {
      codeLabel: `${statusCode} Server error`,
      defaultTitle: 'Workspace execution error',
      defaultHint:
        hint || 'An unexpected error occurred while processing your request. Retry or choose another model.'
    };
  }

  return {
    codeLabel: 'Interrupted',
    defaultTitle: 'Connection interrupted',
    defaultHint:
      hint || 'Could not complete the request. Verify your connection and try again.'
  };
}

export function ChatErrorBanner({ error, onDismiss, onRetry }: ChatErrorBannerProps) {
  if (!error) return null;

  const isNetwork =
    error.category === 'network' ||
    error.failureKind === 'timeout' ||
    error.failureKind === 'dns' ||
    error.failureKind === 'offline' ||
    error.failureKind === 'unreachable' ||
    error.statusCode === 0 ||
    error.statusCode === 408;
  const is5xx = !isNetwork && (error.category === '5xx' || error.statusCode >= 500);
  const is4xx =
    !isNetwork && (error.category === '4xx' || (error.statusCode >= 400 && error.statusCode < 500));
  const guidance = resolveStatusGuidance(error);

  const pillClass =
    is5xx || isNetwork
      ? 'status-pill-failed'
      : is4xx
        ? 'status-pill-waiting'
        : 'status-pill-failed';

  const statusColor =
    is5xx || isNetwork
      ? 'var(--status-failed-text)'
      : is4xx
        ? 'var(--status-waiting-text)'
        : 'var(--status-failed-text)';

  const IconComponent =
    error.failureKind === 'timeout' || error.statusCode === 408
      ? Clock
      : isNetwork
        ? WifiOff
        : is5xx
          ? ServerCrash
          : error.statusCode === 401 || error.statusCode === 403
            ? ShieldAlert
            : is4xx
              ? AlertTriangle
              : AlertCircle;

  return (
    <aside
      role="alert"
      aria-live="assertive"
      className="rounded-xl border theme-surface p-4"
      style={{ borderColor: statusColor }}
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <IconComponent
            className="h-4 w-4 mt-0.5 shrink-0"
            strokeWidth={1.75}
            style={{ color: statusColor }}
          />

          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold theme-text-primary">
                {error.title || guidance.defaultTitle}
              </h3>
              <span
                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${pillClass}`}
              >
                {guidance.codeLabel}
              </span>
            </div>

            <p className="text-[13.5px] theme-text-primary leading-relaxed break-words">
              {error.message}
            </p>

            <p className="text-xs theme-text-muted leading-relaxed">
              {guidance.defaultHint}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0 self-end sm:self-start">
          {onRetry && (
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg theme-btn-primary px-3 text-xs font-medium whitespace-nowrap"
              title="Retry last message"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Retry</span>
            </button>
          )}
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss error banner"
            className="inline-flex h-8 items-center gap-1 rounded-lg border theme-border theme-elevated theme-hover px-2.5 text-xs font-medium theme-text-secondary whitespace-nowrap"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Dismiss</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
