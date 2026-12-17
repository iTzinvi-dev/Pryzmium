import { useLegalStore } from '../../store/useLegalStore.js';

export function MinimalFooter({ onOpenLegalTab = undefined, visible = false } = {}) {
  const openLegalHub = useLegalStore((state) => state.openLegalHub);
  const openCookieModal = useLegalStore((state) => state.openCookieModal);
  const agreedToTermsVersion = useLegalStore((state) => state.agreedToTermsVersion);

  if (!visible) {
    return null;
  }

  const handleOpenTab = (tabId) => {
    if (typeof onOpenLegalTab === 'function') {
      onOpenLegalTab(tabId);
    }
    openLegalHub(tabId);
  };

  return (
    <footer
      aria-label="Legal links"
      className="relative w-full py-3.5 mt-auto border-t theme-border theme-surface px-4 text-[11px] theme-text-secondary print:hidden"
    >
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2">
        <p className="font-mono text-[11px] theme-text-muted">
          Verify important outputs · Policy {agreedToTermsVersion}
        </p>

        <nav aria-label="Legal center links" className="flex flex-wrap items-center gap-3 text-xs">
          <button
            type="button"
            onClick={() => handleOpenTab('terms')}
            className="theme-text-secondary hover:theme-text-primary transition-colors"
          >
            Terms
          </button>
          <button
            type="button"
            onClick={() => handleOpenTab('privacy')}
            className="theme-text-secondary hover:theme-text-primary transition-colors"
          >
            Privacy
          </button>
          <button
            type="button"
            onClick={() => handleOpenTab('cookies')}
            className="theme-text-secondary hover:theme-text-primary transition-colors"
          >
            Cookies
          </button>
          <button
            type="button"
            onClick={() => handleOpenTab('safety')}
            className="theme-text-secondary hover:theme-text-primary transition-colors"
          >
            Safety
          </button>
          <button
            type="button"
            onClick={openCookieModal}
            className="font-medium theme-text-primary hover:underline underline-offset-2"
          >
            Cookie settings
          </button>
        </nav>
      </div>
    </footer>
  );
}
