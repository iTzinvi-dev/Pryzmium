import { CheckCircle2, Cookie, FileCheck, Lock, LogOut, Scale, ShieldCheck, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { LEGAL_DOCUMENTS } from '../data/legalDocuments.js';

export type LegalTabId = 'terms' | 'privacy' | 'cookies' | 'safety' | 'agreement';

interface LegalSecurityModalProps {
  open: boolean;
  mode?: 'consent' | 'review';
  initialTab?: LegalTabId;
  accountLabel?: string;
  onAcceptAll: () => void;
  onClose?: () => void;
  onDeclineAndSignOut?: () => void;
}

function normalizeTabId(tab: LegalTabId): 'terms' | 'privacy' | 'cookies' | 'safety' {
  if (tab === 'agreement' || tab === 'terms') return 'terms';
  if (tab === 'cookies') return 'cookies';
  if (tab === 'safety') return 'safety';
  return 'privacy';
}

export function LegalSecurityModal({
  open,
  mode = 'consent',
  initialTab = 'privacy',
  accountLabel,
  onAcceptAll,
  onClose,
  onDeclineAndSignOut
}: LegalSecurityModalProps) {
  const [activeTab, setActiveTab] = useState<'terms' | 'privacy' | 'cookies' | 'safety'>(
    normalizeTabId(initialTab)
  );
  const [checkedCookies, setCheckedCookies] = useState(false);
  const [checkedAgreement, setCheckedAgreement] = useState(false);

  useEffect(() => {
    if (open) {
      setActiveTab(normalizeTabId(initialTab));
      setCheckedCookies(false);
      setCheckedAgreement(false);
    }
  }, [open, initialTab, accountLabel]);

  if (!open) return null;

  const canProceed = checkedCookies && checkedAgreement;
  const isReviewMode = mode === 'review';
  const activeDocument = LEGAL_DOCUMENTS[activeTab] || LEGAL_DOCUMENTS.privacy;

  return (
    <div
      className="fixed inset-0 z-50 theme-canvas theme-text-primary flex flex-col h-[100dvh] w-full overflow-x-hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-policy-modal-title"
    >
      <header className="shrink-0 z-30 px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top))] border-b theme-border theme-surface flex items-center justify-between gap-3">
        <nav
          aria-label="Policy sections"
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 flex-1"
        >
          {(
            [
              { id: 'terms', label: 'Terms', icon: Scale },
              { id: 'privacy', label: 'Privacy', icon: FileCheck },
              { id: 'cookies', label: 'Cookies', icon: Cookie },
              { id: 'safety', label: 'Safety', icon: ShieldCheck }
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const isSelected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isSelected
                    ? 'theme-btn-primary border-transparent'
                    : 'theme-border theme-elevated theme-text-secondary theme-hover'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </nav>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close legal and privacy modal"
            className="shrink-0 inline-flex h-9 items-center justify-center gap-1.5 px-3 rounded-lg border theme-border theme-elevated theme-hover text-xs font-medium theme-text-primary whitespace-nowrap"
          >
            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
            <span>Close</span>
          </button>
        )}
      </header>

      <section className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 sm:py-8">
        <article className="mx-auto max-w-3xl space-y-6 pb-8">
          <header className="space-y-2 border-b theme-border pb-6">
            <p className="text-xs font-mono theme-text-muted">
              {isReviewMode ? 'Compliance policy' : 'Onboarding agreement'} · Version{' '}
              {activeDocument.version} · {activeDocument.effectiveDate}
            </p>
            <h2
              id="legal-policy-modal-title"
              className="font-display text-xl sm:text-2xl font-semibold tracking-[-0.02em] theme-text-primary"
            >
              {activeDocument.title}
            </h2>
            <p className="text-xs sm:text-sm theme-text-secondary leading-relaxed">
              Summary of what data is collected, retention windows, cookie controls, and workspace usage rules.
            </p>
          </header>

          <section className="rounded-xl border theme-border theme-surface p-5 space-y-3">
            <h3 className="text-xs font-semibold theme-text-primary">Summary</h3>
            <ul className="space-y-2 text-sm theme-text-secondary leading-relaxed list-disc pl-4">
              {activeDocument.summary.map((item: string, idx: number) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          </section>

          <div className="divide-y theme-border">
            {activeDocument.sections.map(
              (sec: { id: string; heading: string; content: string[] }) => (
                <section key={sec.id} className="py-6 first:pt-2 space-y-3">
                  <h4 className="font-display text-base font-semibold theme-text-primary">
                    {sec.heading}
                  </h4>
                  <div className="space-y-3 text-sm leading-relaxed theme-text-secondary">
                    {sec.content.map((p: string, pIdx: number) => (
                      <p key={pIdx}>{p}</p>
                    ))}
                  </div>
                </section>
              )
            )}
          </div>
        </article>
      </section>

      <footer className="shrink-0 border-t theme-border theme-surface px-4 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:px-6">
        <div className="mx-auto max-w-3xl space-y-3">
          {isReviewMode ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs theme-text-secondary">
                <Lock
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: 'var(--status-read)' }}
                  strokeWidth={1.75}
                />
                <span>
                  Your account consent is active. Manage or delete workspace data anytime in Profile.
                </span>
              </div>
              {onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  className="inline-flex h-9 w-full sm:w-auto items-center justify-center rounded-lg theme-btn-primary px-4 text-xs font-medium whitespace-nowrap shrink-0"
                >
                  Close
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="space-y-2">
                <label className="flex items-start gap-2.5 text-xs theme-text-primary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={checkedCookies}
                    onChange={(e) => setCheckedCookies(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded shrink-0"
                    style={{ accentColor: 'var(--accent-primary)' }}
                  />
                  <span>
                    I accept the <strong className="font-medium">Cookie Policy &amp; Safety Terms</strong> (strictly necessary session, preference, and local history storage).
                  </span>
                </label>
                <label className="flex items-start gap-2.5 text-xs theme-text-primary cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={checkedAgreement}
                    onChange={(e) => setCheckedAgreement(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded shrink-0"
                    style={{ accentColor: 'var(--accent-primary)' }}
                  />
                  <span>
                    I confirm I am at least 13 years old (and 18+ or have parent/guardian consent) and accept the{' '}
                    <strong className="font-medium">Privacy Policy, Terms of Service &amp; Safety Rules</strong>.
                  </span>
                </label>
              </div>

              <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-2.5 pt-1">
                {onDeclineAndSignOut ? (
                  <button
                    type="button"
                    onClick={onDeclineAndSignOut}
                    className="inline-flex h-10 sm:h-9 w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-3.5 text-xs font-medium theme-text-secondary whitespace-nowrap shrink-0"
                  >
                    <LogOut
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--status-destructive)' }}
                      strokeWidth={1.75}
                    />
                    <span>Decline</span>
                  </button>
                ) : (
                  <div />
                )}

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                  {!canProceed && (
                    <button
                      type="button"
                      onClick={() => {
                        setCheckedCookies(true);
                        setCheckedAgreement(true);
                      }}
                      className="inline-flex h-10 sm:h-9 items-center justify-center rounded-lg border theme-border theme-elevated theme-hover px-3.5 text-xs font-medium theme-text-primary whitespace-nowrap shrink-0"
                    >
                      Select all
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={!canProceed}
                    onClick={onAcceptAll}
                    className="inline-flex h-10 sm:h-9 items-center justify-center gap-1.5 rounded-lg theme-btn-primary px-4 text-xs font-medium disabled:opacity-40 whitespace-nowrap shrink-0"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                    <span>Accept &amp; continue</span>
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      </footer>
    </div>
  );
}
