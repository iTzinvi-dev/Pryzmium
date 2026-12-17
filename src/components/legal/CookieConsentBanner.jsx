import { Check, Cookie, Lock, Settings2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLegalStore } from '../../store/useLegalStore.js';

const COOKIE_CATEGORIES = [
  {
    key: 'essential',
    title: 'Strictly necessary',
    badge: 'Always on',
    locked: true,
    description:
      'Required for session authentication, rate-limit protection, CSRF verification, and storing your consent state.'
  },
  {
    key: 'analytics',
    title: 'Performance & diagnostics',
    badge: 'Optional',
    locked: false,
    description:
      'Measures request latency and reliability metrics to help keep workspace response times fast.'
  },
  {
    key: 'functional',
    title: 'Workspace preferences',
    badge: 'Optional',
    locked: false,
    description:
      'Remembers Light/Dark theme, automatic chat scrolling, message density, and composer keybindings.'
  }
];

export function CookieConsentBanner({ hidden = false } = {}) {
  const cookiePreferences = useLegalStore((state) => state.cookiePreferences);
  const hasAcceptedCookies = useLegalStore((state) => state.hasAcceptedCookies);
  const isCookieModalOpen = useLegalStore((state) => state.isCookieModalOpen);
  const isLegalHubOpen = useLegalStore((state) => state.isLegalHubOpen);
  const acceptAllCookies = useLegalStore((state) => state.acceptAllCookies);
  const acceptEssentialOnly = useLegalStore((state) => state.acceptEssentialOnly);
  const saveCookiePreferences = useLegalStore((state) => state.saveCookiePreferences);
  const closeCookieModal = useLegalStore((state) => state.closeCookieModal);
  const openLegalHub = useLegalStore((state) => state.openLegalHub);

  const [isManageExpanded, setIsManageExpanded] = useState(false);
  const [draftPreferences, setDraftPreferences] = useState(cookiePreferences);

  useEffect(() => {
    setDraftPreferences(cookiePreferences);
  }, [cookiePreferences, isCookieModalOpen]);

  useEffect(() => {
    if (isCookieModalOpen) {
      setIsManageExpanded(true);
    }
  }, [isCookieModalOpen]);

  const shouldRender = (!hasAcceptedCookies || isCookieModalOpen) && !isLegalHubOpen && !hidden;
  if (!shouldRender) {
    return null;
  }

  const handleToggleDraft = (key) => {
    if (key === 'essential') return;
    setDraftPreferences((prev) => ({
      ...prev,
      [key]: !prev[key],
      essential: true
    }));
  };

  const handleSaveCustom = () => {
    saveCookiePreferences(draftPreferences);
    setIsManageExpanded(false);
  };

  return (
    <aside
      role="region"
      aria-label="Cookie and privacy preferences"
      className="fixed inset-x-3 bottom-3 sm:left-auto sm:right-5 sm:bottom-5 z-40 max-w-none sm:max-w-md max-h-[80dvh] overflow-y-auto rounded-xl border theme-border-strong theme-elevated p-4 sm:p-5 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-5 theme-text-primary shadow-lg animate-modal-panel"
    >
      <div className="sm:hidden w-9 h-1 rounded-full theme-subtle mx-auto mb-3" aria-hidden="true" />
      <div className="space-y-3.5">
        <header className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <Cookie className="h-4 w-4 mt-0.5 shrink-0 theme-text-secondary" strokeWidth={1.75} />
            <div>
              <h2 className="font-display text-sm font-semibold theme-text-primary">
                Cookie &amp; storage preferences
              </h2>
              <p className="text-[11px] theme-text-muted">
                Privacy &amp; session storage controls
              </p>
            </div>
          </div>

          {hasAcceptedCookies && isCookieModalOpen && (
            <button
              type="button"
              onClick={closeCookieModal}
              aria-label="Close cookie preferences"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg theme-text-secondary theme-hover"
            >
              <X className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}
        </header>

        <p className="text-xs theme-text-secondary leading-relaxed">
          We use strictly necessary storage to secure your session and rate limits. Review our{' '}
          <button
            type="button"
            onClick={() => openLegalHub('cookies')}
            className="font-medium theme-text-primary underline underline-offset-2"
          >
            Cookie Policy
          </button>{' '}
          and{' '}
          <button
            type="button"
            onClick={() => openLegalHub('privacy')}
            className="font-medium theme-text-primary underline underline-offset-2"
          >
            Privacy Policy
          </button>
          .
        </p>

        {isManageExpanded && (
          <div className="border-t border-b theme-border divide-y theme-border py-1">
            {COOKIE_CATEGORIES.map((cat) => {
              const isChecked = cat.locked ? true : Boolean(draftPreferences[cat.key]);
              return (
                <div key={cat.key} className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {cat.locked && (
                        <Lock className="h-3.5 w-3.5 shrink-0 theme-text-muted" strokeWidth={1.75} />
                      )}
                      <span className="text-xs font-medium theme-text-primary truncate">
                        {cat.title}
                      </span>
                    </div>

                    {cat.locked ? (
                      <span className="font-mono text-[11px] theme-text-muted shrink-0">
                        {cat.badge}
                      </span>
                    ) : (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isChecked}
                        aria-label={`Toggle ${cat.title}`}
                        onClick={() => handleToggleDraft(cat.key)}
                        className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                          isChecked
                            ? 'theme-btn-primary border-transparent'
                            : 'theme-border theme-surface'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-current transition-transform ${
                            isChecked ? 'translate-x-4' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    )}
                  </div>

                  <p className="text-[11px] theme-text-secondary leading-relaxed">
                    {cat.description}
                  </p>
                </div>
              );
            })}

            <div className="pt-3 pb-1 flex justify-end">
              <button
                type="button"
                onClick={handleSaveCustom}
                className="inline-flex h-9 w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg theme-btn-primary px-3.5 text-xs font-medium"
              >
                <Check className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Save preferences</span>
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-3 gap-2 pt-0.5">
          <button
            type="button"
            onClick={acceptAllCookies}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg theme-btn-primary px-3 text-xs font-medium whitespace-nowrap"
          >
            <span>Accept all</span>
          </button>

          <button
            type="button"
            onClick={acceptEssentialOnly}
            className="inline-flex h-9 items-center justify-center rounded-lg border theme-border theme-surface theme-hover px-3 text-xs font-medium theme-text-primary whitespace-nowrap"
          >
            <span>Essential only</span>
          </button>

          <button
            type="button"
            onClick={() => setIsManageExpanded((prev) => !prev)}
            aria-expanded={isManageExpanded}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border theme-border theme-surface theme-hover px-3 text-xs font-medium theme-text-secondary whitespace-nowrap"
          >
            <Settings2 className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
            <span>{isManageExpanded ? 'Hide' : 'Manage'}</span>
          </button>
        </div>
      </div>
    </aside>
  );
}
