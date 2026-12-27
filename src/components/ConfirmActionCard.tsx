import { AlertTriangle, Check, CheckCircle2, Clock, ShieldAlert, X, XCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { PendingActionDoc } from '../types/agent.ts';

interface ConfirmActionCardProps {
  action: PendingActionDoc;
  onDecision: (action: PendingActionDoc, decision: 'approve' | 'reject') => Promise<void>;
}

export function ConfirmActionCard({ action, onDecision }: ConfirmActionCardProps) {
  const [remainingSeconds, setRemainingSeconds] = useState<number>(() =>
    Math.max(0, Math.floor((action.expiresAtMs - Date.now()) / 1000))
  );
  const [submitting, setSubmitting] = useState<'approve' | 'reject' | null>(null);

  useEffect(() => {
    if (action.status !== 'pending') return;
    const interval = setInterval(() => {
      const next = Math.max(0, Math.floor((action.expiresAtMs - Date.now()) / 1000));
      setRemainingSeconds(next);
    }, 1000);
    return () => clearInterval(interval);
  }, [action.expiresAtMs, action.status]);

  let parsedArgs: Record<string, unknown> = {};
  try {
    parsedArgs = JSON.parse(action.argsPreview);
  } catch {
    parsedArgs = {};
  }

  const isExpired =
    action.status === 'expired' || (action.status === 'pending' && remainingSeconds <= 0);
  const minutes = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
  const seconds = String(remainingSeconds % 60).padStart(2, '0');
  const isDestructive = action.risk === 'destructive';

  const handleAction = async (decision: 'approve' | 'reject') => {
    if (submitting || action.status !== 'pending' || isExpired) return;
    setSubmitting(decision);
    try {
      await onDecision(action, decision);
    } finally {
      setSubmitting(null);
    }
  };

  const renderStatusPill = () => {
    if (action.status === 'executed') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full status-pill-success px-2.5 py-0.5 text-xs font-medium">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
          <span>Executed</span>
        </span>
      );
    }
    if (action.status === 'rejected') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full status-pill-failed px-2.5 py-0.5 text-xs font-medium">
          <XCircle className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
          <span>Rejected</span>
        </span>
      );
    }
    if (isExpired) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full status-pill-neutral px-2.5 py-0.5 text-xs font-medium">
          <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
          <span>Expired</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full status-pill-waiting px-2.5 py-0.5 text-xs font-medium tabular-nums">
        <Clock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
        <span>Waiting approval · {minutes}:{seconds}</span>
      </span>
    );
  };

  return (
    <section
      aria-label="Action approval review"
      className="mt-4 rounded-xl border theme-border-strong theme-surface overflow-hidden"
    >
      <div className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-b theme-border theme-subtle">
        <div className="flex items-center gap-2 min-w-0">
          <ShieldAlert
            className="h-4 w-4 shrink-0"
            strokeWidth={1.75}
            style={{
              color: isDestructive
                ? 'var(--status-failed-text)'
                : 'var(--status-waiting-text)'
            }}
          />
          <h4 className="text-sm font-semibold theme-text-primary">
            {isDestructive ? 'Confirm destructive action' : 'Review action before running'}
          </h4>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-xs theme-text-muted">{action.toolName}</span>
          <span
            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${
              isDestructive ? 'status-pill-failed' : 'status-pill-waiting'
            }`}
          >
            {isDestructive ? 'Destructive' : 'Write'}
          </span>
          {renderStatusPill()}
        </div>
      </div>

      <div className="px-4 py-3 flex items-start gap-2.5 text-sm theme-text-secondary border-b theme-border">
        <AlertTriangle
          className="h-4 w-4 shrink-0 mt-0.5"
          strokeWidth={1.75}
          style={{
            color: isDestructive
              ? 'var(--status-failed-text)'
              : 'var(--status-waiting-text)'
          }}
        />
        <p className="leading-relaxed">{action.warningText}</p>
      </div>

      {Object.keys(parsedArgs).length > 0 && (
        <div className="px-4 py-3 space-y-2 theme-canvas">
          <p className="text-xs font-medium theme-text-muted">What will happen</p>
          <dl className="divide-y theme-border text-xs">
            {Object.entries(parsedArgs).map(([key, value]) => (
              <div
                key={key}
                className="grid grid-cols-1 sm:grid-cols-4 gap-1 py-2 first:pt-0 last:pb-0"
              >
                <dt className="font-mono theme-text-muted">{key}</dt>
                <dd className="sm:col-span-3 font-mono theme-text-primary break-words whitespace-pre-wrap">
                  {typeof value === 'string' ? value : JSON.stringify(value)}
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      <div className="px-4 py-3 border-t theme-border theme-surface flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs theme-text-muted">
          {isDestructive
            ? 'This action cannot be undone once confirmed.'
            : 'Nothing is sent or modified until you approve.'}
        </p>

        {action.status === 'pending' && !isExpired ? (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={submitting !== null}
              onClick={() => handleAction('reject')}
              className="inline-flex h-11 items-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-3.5 text-xs font-medium theme-text-primary whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>{submitting === 'reject' ? 'Rejecting…' : 'Reject'}</span>
            </button>
            <button
              type="button"
              disabled={submitting !== null}
              onClick={() => handleAction('approve')}
              className={`inline-flex h-11 items-center gap-1.5 rounded-lg px-4 text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-50 ${
                isDestructive ? 'theme-btn-danger' : 'theme-btn-primary'
              }`}
            >
              <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>
                {submitting === 'approve'
                  ? 'Executing…'
                  : isDestructive
                    ? 'Confirm & delete'
                    : 'Approve & run'}
              </span>
            </button>
          </div>
        ) : (
          renderStatusPill()
        )}
      </div>
    </section>
  );
}
