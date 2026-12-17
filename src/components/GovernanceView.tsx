import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  LogOut,
  RotateCcw,
  Trash2
} from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import { ModelInfo, ModelProvider, UserProfileDoc } from '../types/agent.ts';

interface GovernanceViewProps {
  uid: string;
  email: string | null;
  displayName: string;
  profile: UserProfileDoc | null;
  models?: ModelInfo[];
  chatCount: number;
  hasGoogleToken?: boolean;
  isServerSession?: boolean;
  limits: {
    maxRequestsPerMinute: number;
    maxRequestsPerDay: number;
    maxTokensPerDay: number;
    maxMessageLength: number;
  };
  onUpdateUsername: (nextUsername: string) => Promise<void>;
  onClearAllConversations: () => Promise<void>;
  onDeleteAllUserData: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

const PROVIDER_RATE_CAPS: Array<{
  providerKey: ModelProvider;
  label: string;
  defaultLimit: number;
  defaultModelCount: number;
}> = [
  { providerKey: 'xkiro', label: 'alpha', defaultLimit: 6, defaultModelCount: 45 },
  { providerKey: 'groq', label: 'beta', defaultLimit: 10, defaultModelCount: 13 },
  { providerKey: 'openrouter', label: 'gama', defaultLimit: 25, defaultModelCount: 10 },
  { providerKey: 'gemini', label: 'delta', defaultLimit: 12, defaultModelCount: 3 }
];

export function GovernanceView({
  email,
  displayName,
  profile,
  models = [],
  chatCount,
  hasGoogleToken = false,
  limits,
  onUpdateUsername,
  onClearAllConversations,
  onDeleteAllUserData,
  onSignOut
}: GovernanceViewProps) {
  const effectiveName = (profile?.displayName || displayName || 'Workspace Operator').trim();
  const effectiveEmail = profile?.email || email || 'user@example.com';

  const [usernameDraft, setUsernameDraft] = useState(effectiveName);
  const [savingUsername, setSavingUsername] = useState(false);
  const [usernameStatus, setUsernameStatus] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [confirmDeleteStep, setConfirmDeleteStep] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [clearingChats, setClearingChats] = useState(false);
  const [clearChatsNotice, setClearChatsNotice] = useState<string | null>(null);
  const [dataActionError, setDataActionError] = useState<string | null>(null);

  useEffect(() => {
    setUsernameDraft(effectiveName);
  }, [effectiveName]);

  const providerRows = PROVIDER_RATE_CAPS.map((item) => {
    const matchedModels = models.filter(
      (m) => m.provider === item.providerKey && !m.isAutoOrchestrator
    );
    const modelCount =
      matchedModels.length > 0 ? matchedModels.length : item.defaultModelCount;
    const limit24h = Math.max(
      1,
      matchedModels[0]?.providerLimit24h ??
        matchedModels[0]?.dailyLimit24h ??
        item.defaultLimit
    );
    const remaining24h = Math.max(
      0,
      Math.min(
        limit24h,
        matchedModels[0]?.providerRemaining24h ??
          matchedModels[0]?.remaining24h ??
          limit24h
      )
    );
    const used24h = Math.max(0, limit24h - remaining24h);
    const usedPercent24h = Math.min(100, Math.round((used24h / limit24h) * 100));
    const isExhausted = remaining24h <= 0;
    const isAtOrAbove90 = isExhausted || usedPercent24h >= 90;
    const isApproaching90 = !isAtOrAbove90 && usedPercent24h >= 80;
    const showWarningAlert = isAtOrAbove90 || isApproaching90;

    return {
      ...item,
      modelCount,
      limit24h,
      remaining24h,
      used24h,
      usedPercent24h,
      isExhausted,
      isAtOrAbove90,
      isApproaching90,
      showWarningAlert
    };
  });

  const syncedProviderUsedTotal = providerRows.reduce((sum, row) => sum + row.used24h, 0);
  const syncedProviderLimitTotal = providerRows.reduce((sum, row) => sum + row.limit24h, 0);

  const requestsUsed = Math.max(profile?.dailyRequestsCount || 0, syncedProviderUsedTotal);
  const requestsMax = Math.max(1, limits.maxRequestsPerDay || syncedProviderLimitTotal);
  const requestsPercent = Math.min(100, Math.round((requestsUsed / requestsMax) * 100));

  const tokensUsed = profile?.dailyTokensUsed || 0;
  const tokensMax = Math.max(1, limits.maxTokensPerDay);
  const tokensPercent = Math.min(100, Math.round((tokensUsed / tokensMax) * 100));

  const resetDateLabel = profile?.lastResetDate || new Date().toISOString().slice(0, 10);
  const trimmedDraft = usernameDraft.trim();
  const isUsernameUnchanged = trimmedDraft === effectiveName;

  const monogram =
    effectiveName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('') || 'VO';

  const handleUsernameSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setUsernameStatus(null);

    if (!trimmedDraft) {
      setUsernameStatus({
        type: 'error',
        message: 'Enter a display name between 1 and 80 characters.'
      });
      return;
    }

    if (trimmedDraft.length > 80) {
      setUsernameStatus({
        type: 'error',
        message: 'Display name must be 80 characters or fewer.'
      });
      return;
    }

    setSavingUsername(true);
    try {
      await onUpdateUsername(trimmedDraft);
      setUsernameStatus({
        type: 'success',
        message: `Display name updated to "${trimmedDraft}".`
      });
    } catch (err) {
      setUsernameStatus({
        type: 'error',
        message: err instanceof Error ? err.message : 'Unable to update display name.'
      });
    } finally {
      setSavingUsername(false);
    }
  };

  const handleClearConversationsClick = async () => {
    setClearingChats(true);
    setClearChatsNotice(null);
    setDataActionError(null);
    try {
      await onClearAllConversations();
      setClearChatsNotice('All conversation threads and history have been cleared.');
    } catch (err) {
      setDataActionError(
        err instanceof Error ? err.message : 'Failed to clear conversation history.'
      );
    } finally {
      setClearingChats(false);
    }
  };

  const handleConfirmPurge = async () => {
    setDeleting(true);
    setDataActionError(null);
    try {
      await onDeleteAllUserData();
      setConfirmDeleteStep(false);
    } catch (err) {
      setDataActionError(
        err instanceof Error ? err.message : 'Failed to purge workspace data.'
      );
    } finally {
      setDeleting(false);
    }
  };

  const hasCriticalProvider = providerRows.some((r) => r.isAtOrAbove90);
  const hasApproachingProvider = providerRows.some((r) => r.isApproaching90);

  return (
    <div className="mx-auto max-w-4xl px-4 sm:px-6 md:px-8 py-6 sm:py-8 space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b theme-border pb-6">
        <div className="space-y-1">
          <h1 className="font-display text-xl sm:text-2xl font-semibold tracking-[-0.02em] theme-text-primary">
            Profile &amp; usage
          </h1>
          <p className="text-xs sm:text-sm theme-text-secondary max-w-xl leading-relaxed">
            Manage your workspace identity, daily request quotas, and account data controls.
          </p>
        </div>

        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-3.5 text-xs font-medium theme-text-primary whitespace-nowrap shrink-0"
        >
          <LogOut
            className="h-3.5 w-3.5 shrink-0"
            style={{ color: 'var(--status-destructive)' }}
            strokeWidth={1.75}
          />
          <span>Sign out</span>
        </button>
      </header>

      <section
        aria-label="Account identity"
        className="rounded-xl border theme-border theme-surface p-5"
      >
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-5 flex items-center gap-3.5">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border theme-border theme-subtle font-display text-sm font-semibold theme-text-primary"
              aria-hidden="true"
            >
              {monogram}
            </div>

            <div className="min-w-0 space-y-0.5">
              <h2 className="font-display text-base font-semibold theme-text-primary truncate">
                {effectiveName}
              </h2>
              <p className="text-xs theme-text-secondary truncate">{effectiveEmail}</p>
              <p className="font-mono text-[11px] theme-text-muted tabular-nums">
                {profile?.plan === 'pro' ? 'Pro plan' : 'Free plan'} ·{' '}
                {hasGoogleToken ? 'Google connected' : 'Standard session'} · {chatCount}{' '}
                {chatCount === 1 ? 'thread' : 'threads'}
              </p>
            </div>
          </div>

          <form
            onSubmit={handleUsernameSubmit}
            className="lg:col-span-7 lg:border-l theme-border lg:pl-6 space-y-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="profile-username-input"
                className="text-xs font-medium theme-text-primary"
              >
                Display name
              </label>
              <span className="font-mono text-[11px] theme-text-muted tabular-nums">
                {trimmedDraft.length}/80
              </span>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                id="profile-username-input"
                type="text"
                value={usernameDraft}
                onChange={(e) => {
                  setUsernameDraft(e.target.value);
                  if (usernameStatus) setUsernameStatus(null);
                }}
                maxLength={80}
                placeholder="Display name"
                className="h-10 sm:h-9 flex-1 rounded-lg border theme-border theme-canvas px-3 text-base md:text-xs theme-text-primary placeholder:opacity-50 focus:outline-none"
              />

              <div className="flex items-center gap-2 shrink-0">
                {!isUsernameUnchanged && (
                  <button
                    type="button"
                    disabled={savingUsername}
                    onClick={() => {
                      setUsernameDraft(effectiveName);
                      setUsernameStatus(null);
                    }}
                    className="inline-flex h-10 sm:h-9 flex-1 sm:flex-initial items-center justify-center rounded-lg border theme-border theme-surface theme-hover px-3 text-xs font-medium theme-text-secondary whitespace-nowrap shrink-0"
                  >
                    Reset
                  </button>
                )}

                <button
                  type="submit"
                  disabled={savingUsername || !trimmedDraft || isUsernameUnchanged}
                  className="inline-flex h-10 sm:h-9 flex-1 sm:flex-initial items-center justify-center gap-1.5 rounded-lg theme-btn-primary px-3.5 text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-40"
                >
                  <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>{savingUsername ? 'Saving…' : 'Save'}</span>
                </button>
              </div>
            </div>

            {usernameStatus ? (
              <p
                role="status"
                className="flex items-center gap-1.5 text-xs font-mono"
                style={{
                  color:
                    usernameStatus.type === 'success'
                      ? 'var(--status-read)'
                      : 'var(--status-destructive)'
                }}
              >
                {usernameStatus.type === 'success' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{usernameStatus.message}</span>
              </p>
            ) : (
              <p className="text-[11px] theme-text-muted">
                Shown on your workspace sessions and shared snapshots.
              </p>
            )}
          </form>
        </div>
      </section>

      <section
        aria-label="Daily usage quotas"
        className="grid grid-cols-1 sm:grid-cols-2 gap-4"
      >
        <div className="rounded-xl border theme-border theme-surface p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-medium theme-text-secondary">Daily requests</span>
            <span
              className="inline-flex items-center gap-1 font-mono text-xs tabular-nums"
              style={{
                color:
                  requestsPercent >= 90
                    ? 'var(--status-failed-text)'
                    : requestsPercent >= 80
                      ? 'var(--status-waiting-text)'
                      : 'var(--text-muted)'
              }}
            >
              {requestsPercent >= 80 && <AlertTriangle className="h-3 w-3 shrink-0" />}
              <span>{requestsPercent}% used</span>
            </span>
          </div>

          <p className="font-mono text-2xl font-medium theme-text-primary tabular-nums">
            {requestsUsed.toLocaleString()}{' '}
            <span className="text-xs font-normal theme-text-muted">
              / {limits.maxRequestsPerDay.toLocaleString()}
            </span>
          </p>

          <div className="h-1.5 w-full rounded-full overflow-hidden theme-subtle">
            <div
              className="h-full rounded-full transition-[width] duration-200"
              style={{
                width: `${Math.max(requestsUsed > 0 ? 3 : 0, requestsPercent)}%`,
                backgroundColor:
                  requestsPercent >= 90
                    ? 'var(--status-failed-text)'
                    : requestsPercent >= 75
                      ? 'var(--status-waiting-text)'
                      : 'var(--accent)'
              }}
            />
          </div>

          <p className="text-[11px] font-mono theme-text-muted tabular-nums">
            Burst cap {limits.maxRequestsPerMinute} req/min · Resets 00:00 UTC
          </p>
        </div>

        <div className="rounded-xl border theme-border theme-surface p-5 space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-xs font-medium theme-text-secondary">Daily tokens</span>
            <span
              className="inline-flex items-center gap-1 font-mono text-xs tabular-nums"
              style={{
                color:
                  tokensPercent >= 90
                    ? 'var(--status-failed-text)'
                    : tokensPercent >= 80
                      ? 'var(--status-waiting-text)'
                      : 'var(--text-muted)'
              }}
            >
              {tokensPercent >= 80 && <AlertTriangle className="h-3 w-3 shrink-0" />}
              <span>{tokensPercent}% used</span>
            </span>
          </div>

          <p className="font-mono text-2xl font-medium theme-text-primary tabular-nums">
            {tokensUsed.toLocaleString()}{' '}
            <span className="text-xs font-normal theme-text-muted">
              / {limits.maxTokensPerDay.toLocaleString()}
            </span>
          </p>

          <div className="h-1.5 w-full rounded-full overflow-hidden theme-subtle">
            <div
              className="h-full rounded-full transition-[width] duration-200"
              style={{
                width: `${Math.max(tokensUsed > 0 ? 3 : 0, tokensPercent)}%`,
                backgroundColor:
                  tokensPercent >= 90
                    ? 'var(--status-failed-text)'
                    : tokensPercent >= 75
                      ? 'var(--status-waiting-text)'
                      : 'var(--accent)'
              }}
            />
          </div>

          <p className="text-[11px] font-mono theme-text-muted tabular-nums">
            Cycle {resetDateLabel} · {limits.maxMessageLength.toLocaleString()} chars max per prompt
          </p>
        </div>
      </section>

      <section
        aria-label="24-hour provider rate caps"
        className="rounded-xl border theme-border theme-surface overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b theme-border theme-subtle px-5 py-3">
          <h2 className="text-xs font-medium theme-text-primary">
            24-hour rate caps
          </h2>
          <span
            className="font-mono text-[11px] tabular-nums"
            style={{
              color: hasCriticalProvider
                ? 'var(--status-destructive)'
                : hasApproachingProvider
                  ? 'var(--status-write)'
                  : 'var(--text-muted)'
            }}
          >
            {hasCriticalProvider
              ? '90%+ cap alert'
              : hasApproachingProvider
                ? 'Near 90% cap'
                : `${models.length > 0 ? models.length : 71} models · Resets 00:00 UTC`}
          </span>
        </div>

        <div className="divide-y theme-border">
          {providerRows.map((row) => {
            const barColor = row.isAtOrAbove90
              ? 'var(--status-destructive)'
              : row.isApproaching90 || row.usedPercent24h >= 75
                ? 'var(--status-write)'
                : 'var(--accent-primary)';

            const textColor = row.isAtOrAbove90
              ? 'var(--status-destructive)'
              : row.isApproaching90
                ? 'var(--status-write)'
                : 'var(--text-primary)';

            return (
              <div
                key={row.providerKey}
                className="px-5 py-3.5 grid grid-cols-1 sm:grid-cols-12 items-center gap-3 text-xs"
              >
                <div className="sm:col-span-3 flex items-baseline gap-2 min-w-0">
                  <span className="font-mono font-medium theme-text-primary">{row.label}</span>
                  <span className="font-mono text-[11px] theme-text-muted tabular-nums">
                    {row.modelCount} {row.modelCount === 1 ? 'model' : 'models'}
                  </span>
                </div>

                <div className="sm:col-span-5">
                  <div
                    role="progressbar"
                    aria-label={`${row.label} 24-hour provider usage`}
                    aria-valuenow={row.usedPercent24h}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="h-1.5 w-full rounded-full overflow-hidden theme-subtle"
                  >
                    <div
                      className="h-full rounded-full transition-[width] duration-200"
                      style={{
                        width: `${Math.max(row.used24h > 0 ? 4 : 0, row.usedPercent24h)}%`,
                        backgroundColor: barColor
                      }}
                    />
                  </div>
                </div>

                <div className="sm:col-span-4 flex items-center justify-between sm:justify-end gap-2 font-mono text-[11px] tabular-nums">
                  {row.showWarningAlert && (
                    <span
                      className="inline-flex items-center gap-1"
                      style={{
                        color: row.isAtOrAbove90
                          ? 'var(--status-destructive)'
                          : 'var(--status-write)'
                      }}
                    >
                      <AlertTriangle className="h-3 w-3 shrink-0" />
                      <span>{row.isExhausted ? 'Limit reached' : `${row.remaining24h} left`}</span>
                    </span>
                  )}
                  <span style={{ color: textColor }}>
                    {row.used24h}/{row.limit24h} ({row.usedPercent24h}%)
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {dataActionError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border theme-elevated px-4 py-3 text-xs font-mono"
          style={{
            borderColor: 'var(--status-destructive)',
            color: 'var(--status-destructive)'
          }}
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{dataActionError}</span>
        </div>
      )}

      <section
        aria-label="Data controls"
        className="rounded-xl border theme-border theme-surface divide-y theme-border overflow-hidden"
      >
        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 max-w-xl">
            <h2 className="text-sm font-semibold theme-text-primary">
              Clear conversation history
            </h2>
            <p className="text-xs theme-text-secondary leading-relaxed">
              Remove all {chatCount} active {chatCount === 1 ? 'thread' : 'threads'} across local and cloud storage while keeping your connectors, audit trail, and profile.
            </p>
            {clearChatsNotice && (
              <p
                role="status"
                className="flex items-center gap-1.5 pt-1 text-xs font-mono"
                style={{ color: 'var(--status-read)' }}
              >
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>{clearChatsNotice}</span>
              </p>
            )}
          </div>

          <button
            type="button"
            disabled={clearingChats}
            onClick={handleClearConversationsClick}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border theme-border theme-surface theme-hover px-3.5 text-xs font-medium theme-text-primary whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RotateCcw
              className={`h-3.5 w-3.5 shrink-0 ${clearingChats ? 'animate-spin' : ''}`}
              strokeWidth={1.75}
            />
            <span>{clearingChats ? 'Clearing…' : 'Clear conversations'}</span>
          </button>
        </div>

        <div className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1 max-w-xl">
            <h2
              className="text-sm font-semibold"
              style={{ color: 'var(--status-destructive)' }}
            >
              Delete workspace data &amp; revoke access
            </h2>
            <p className="text-xs theme-text-secondary leading-relaxed">
              Permanently erase all sessions, messages, approvals, and audit records, reset daily counters, and revoke{' '}
              {hasGoogleToken ? 'your active Google OAuth token' : 'cached OAuth tokens'}.
            </p>
          </div>

          {!confirmDeleteStep ? (
            <button
              type="button"
              onClick={() => setConfirmDeleteStep(true)}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border theme-border theme-surface theme-hover px-3.5 text-xs font-medium theme-text-primary whitespace-nowrap shrink-0"
            >
              <Trash2
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: 'var(--status-destructive)' }}
                strokeWidth={1.75}
              />
              <span>Delete my data</span>
            </button>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteStep(false)}
                className="inline-flex h-9 items-center justify-center rounded-lg border theme-border theme-surface theme-hover px-3 text-xs font-medium theme-text-primary whitespace-nowrap shrink-0"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleConfirmPurge}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg theme-btn-danger px-3.5 text-xs font-medium whitespace-nowrap shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>{deleting ? 'Deleting…' : 'Confirm deletion'}</span>
              </button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
