import {
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Cookie,
  FileText,
  Lock,
  Menu,
  Printer,
  Scale,
  Search,
  ShieldAlert,
  ShieldCheck,
  X
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LEGAL_DOCUMENTS, LEGAL_TABS } from '../../data/legalDocuments.js';
import { useLegalStore } from '../../store/useLegalStore.js';

function getTabIcon(tabId) {
  switch (tabId) {
    case 'terms':
      return <Scale className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />;
    case 'privacy':
      return <Lock className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />;
    case 'cookies':
      return <Cookie className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />;
    case 'safety':
      return <ShieldCheck className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />;
    default:
      return <FileText className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />;
  }
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderHighlightedText(text, query) {
  const trimmed = (query || '').trim();
  if (!trimmed || !text) {
    return text;
  }

  const regex = new RegExp(`(${escapeRegExp(trimmed)})`, 'gi');
  const parts = text.split(regex);
  if (parts.length === 1) {
    return text;
  }

  const needle = trimmed.toLowerCase();
  return parts.map((part, idx) =>
    part.toLowerCase() === needle ? (
      <mark key={idx} className="chat-search-highlight">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export function LegalHub({ onBackToApp = undefined, standalone = false } = {}) {
  const activeTab = useLegalStore((state) => state.activeTab);
  const setActiveTab = useLegalStore((state) => state.setActiveTab);
  const closeLegalHub = useLegalStore((state) => state.closeLegalHub);
  const openCookieModal = useLegalStore((state) => state.openCookieModal);
  const agreedToTermsVersion = useLegalStore((state) => state.agreedToTermsVersion);
  const setAgreedToTermsVersion = useLegalStore((state) => state.setAgreedToTermsVersion);

  const [searchQuery, setSearchQuery] = useState('');
  const [activeSectionId, setActiveSectionId] = useState('');
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [acknowledgedNotice, setAcknowledgedNotice] = useState(false);

  const scrollContainerRef = useRef(null);

  const activeDocument = useMemo(
    () => LEGAL_DOCUMENTS[activeTab] || LEGAL_DOCUMENTS.terms,
    [activeTab]
  );

  const filteredSections = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      return activeDocument.sections;
    }
    return activeDocument.sections.filter(
      (sec) =>
        sec.heading.toLowerCase().includes(q) ||
        sec.content.some((paragraph) => paragraph.toLowerCase().includes(q))
    );
  }, [activeDocument, searchQuery]);

  const crossDocMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return {};
    const counts = {};
    for (const tab of LEGAL_TABS) {
      const doc = LEGAL_DOCUMENTS[tab.id];
      if (!doc) continue;
      let matches = 0;
      for (const sec of doc.sections) {
        if (sec.heading.toLowerCase().includes(q)) matches += 1;
        for (const p of sec.content) {
          if (p.toLowerCase().includes(q)) matches += 1;
        }
      }
      counts[tab.id] = matches;
    }
    return counts;
  }, [searchQuery]);

  useEffect(() => {
    if (filteredSections.length > 0) {
      setActiveSectionId(filteredSections[0].id);
    }
  }, [activeTab, filteredSections]);

  useEffect(() => {
    const rootEl = scrollContainerRef.current;
    const sectionElements = filteredSections
      .map((sec) => document.getElementById(sec.id))
      .filter(Boolean);

    if (sectionElements.length === 0) {
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);

        if (visible.length > 0 && visible[0].target?.id) {
          setActiveSectionId(visible[0].target.id);
        }
      },
      {
        root: rootEl || null,
        rootMargin: '-10% 0px -70% 0px',
        threshold: [0, 0.2, 0.5, 1]
      }
    );

    for (const el of sectionElements) {
      observer.observe(el);
    }

    return () => observer.disconnect();
  }, [filteredSections, activeTab]);

  const handleScrollToSection = (sectionId) => {
    setActiveSectionId(sectionId);
    setMobileDrawerOpen(false);
    const target = document.getElementById(sectionId);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleReturnHome = () => {
    if (typeof onBackToApp === 'function') {
      onBackToApp();
    } else {
      closeLegalHub();
    }
  };

  const handleAcknowledgeVersion = () => {
    setAgreedToTermsVersion(activeDocument.version);
    setAcknowledgedNotice(true);
    window.setTimeout(() => setAcknowledgedNotice(false), 2500);
  };

  return (
    <div
      className={`${
        standalone ? 'min-h-[100dvh]' : 'fixed inset-0 z-50 h-[100dvh]'
      } w-full flex flex-col overflow-x-hidden theme-canvas theme-text-primary`}
      role="dialog"
      aria-modal="true"
      aria-label="Legal and trust center"
    >
      <header className="shrink-0 z-30 border-b theme-border theme-surface px-4 py-3 pt-[calc(0.75rem+env(safe-area-inset-top))] print:hidden">
        <div className="mx-auto flex max-w-6xl flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <nav
              aria-label="Legal documents"
              className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 flex-1"
            >
              {LEGAL_TABS.map((tab) => {
                const isSelected = activeTab === tab.id;
                const matchCount = crossDocMatches[tab.id] || 0;
                const shortLabel =
                  tab.id === 'terms'
                    ? 'Terms'
                    : tab.id === 'privacy'
                      ? 'Privacy'
                      : tab.id === 'cookies'
                        ? 'Cookies'
                        : 'Safety';
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      isSelected
                        ? 'theme-btn-primary border-transparent'
                        : 'theme-border theme-elevated theme-text-secondary theme-hover'
                    }`}
                  >
                    {getTabIcon(tab.id)}
                    <span className="sm:hidden">{shortLabel}</span>
                    <span className="hidden sm:inline">{tab.label}</span>
                    {searchQuery.trim() ? (
                      <span className="font-mono text-[10px] opacity-80">
                        ({matchCount})
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </nav>

            <button
              type="button"
              onClick={handleReturnHome}
              aria-label="Close legal center"
              className="shrink-0 inline-flex h-9 items-center justify-center gap-1.5 px-3 rounded-lg border theme-border theme-elevated theme-hover text-xs font-medium theme-text-primary whitespace-nowrap"
            >
              <X className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Close</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => setMobileDrawerOpen((prev) => !prev)}
                aria-label="Open table of contents"
                className="inline-flex lg:hidden h-9 items-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-3 text-xs font-medium theme-text-primary shrink-0"
              >
                {mobileDrawerOpen ? (
                  <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                ) : (
                  <Menu className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
                <span>Sections ({filteredSections.length})</span>
              </button>

              <nav aria-label="Breadcrumb" className="hidden sm:flex items-center gap-1.5 text-xs min-w-0">
                <button
                  type="button"
                  onClick={handleReturnHome}
                  className="inline-flex items-center gap-1 font-medium theme-text-secondary hover:theme-text-primary transition-colors shrink-0"
                >
                  <ArrowLeft className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span>Workspace</span>
                </button>
                <ChevronRight className="h-3.5 w-3.5 theme-text-muted shrink-0" strokeWidth={1.75} />
                <span className="theme-text-secondary truncate">Legal center</span>
                <ChevronRight className="h-3.5 w-3.5 theme-text-muted shrink-0" strokeWidth={1.75} />
                <span className="font-medium theme-text-primary truncate">
                  {activeDocument.title}
                </span>
              </nav>
            </div>

            <div className="flex flex-1 sm:flex-initial items-center justify-end gap-2 min-w-[200px]">
              <div className="flex flex-1 sm:w-56 items-center gap-2 rounded-lg border theme-border theme-elevated px-3 h-9">
                <Search className="h-3.5 w-3.5 shrink-0 theme-text-muted" strokeWidth={1.75} />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search"
                  aria-label="Search legal documents"
                  className="w-full bg-transparent text-base md:text-xs theme-text-primary placeholder:theme-text-muted focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search query"
                    className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded theme-text-muted hover:theme-text-primary"
                  >
                    <X className="h-3 w-3" strokeWidth={1.75} />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-3 text-xs font-medium theme-text-primary whitespace-nowrap shrink-0"
              >
                <Printer className="h-3.5 w-3.5 shrink-0 theme-text-secondary" strokeWidth={1.75} />
                <span className="hidden sm:inline">Print</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      {mobileDrawerOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex flex-col justify-end bg-black/55 backdrop-blur-xs"
          onClick={() => setMobileDrawerOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Table of contents"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full rounded-t-xl max-h-[85dvh] overflow-y-auto border-t theme-border theme-surface p-5 pb-[calc(1.5rem+env(safe-area-inset-bottom))] theme-text-primary animate-modal-panel space-y-4"
          >
            <div className="w-9 h-1 rounded-full theme-subtle mx-auto" aria-hidden="true" />

            <div className="flex items-center justify-between border-b theme-border pb-3">
              <div>
                <h2 className="font-display text-sm font-semibold theme-text-primary">
                  Sections
                </h2>
                <p className="font-mono text-[11px] theme-text-muted">
                  {activeDocument.title} ({filteredSections.length})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Close table of contents"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg border theme-border theme-elevated theme-text-primary"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </div>

            <ol className="space-y-1">
              {filteredSections.map((sec) => {
                const isActive = activeSectionId === sec.id;
                return (
                  <li key={sec.id}>
                    <button
                      type="button"
                      onClick={() => handleScrollToSection(sec.id)}
                      className={`w-full min-h-[42px] flex items-center rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                        isActive
                          ? 'theme-elevated font-medium theme-text-primary border theme-border'
                          : 'theme-text-secondary theme-hover'
                      }`}
                    >
                      <span className="line-clamp-1">{sec.heading}</span>
                    </button>
                  </li>
                );
              })}
            </ol>

            <div className="border-t theme-border pt-3">
              <button
                type="button"
                onClick={() => {
                  setMobileDrawerOpen(false);
                  openCookieModal();
                }}
                className="w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg theme-btn-primary px-4 text-xs font-medium"
              >
                <Cookie className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                <span>Cookie preferences</span>
              </button>
            </div>
          </div>
        </div>
      )}

      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 sm:py-8 scroll-smooth">
        <div className="mx-auto grid max-w-6xl grid-cols-1 lg:grid-cols-12 gap-8 pb-[calc(2.5rem+env(safe-area-inset-bottom))]">
          <aside
            aria-label="Document navigation"
            className="hidden lg:block lg:col-span-4 xl:col-span-3 print:hidden"
          >
            <div className="lg:sticky lg:top-6 space-y-5">
              <div className="space-y-1.5">
                <p className="px-2.5 text-xs font-medium theme-text-muted">Documents</p>
                <nav className="flex flex-col gap-0.5" aria-label="Legal documents">
                  {LEGAL_TABS.map((tab) => {
                    const isSelected = activeTab === tab.id;
                    const matchCount = crossDocMatches[tab.id] || 0;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveTab(tab.id)}
                        className={`flex h-9 items-center justify-between gap-2 rounded-lg px-2.5 text-left text-xs transition-colors ${
                          isSelected
                            ? 'theme-surface font-medium theme-text-primary border theme-border'
                            : 'border border-transparent theme-text-secondary theme-hover'
                        }`}
                      >
                        <span className="flex items-center gap-2 truncate">
                          {getTabIcon(tab.id)}
                          <span className="truncate">{tab.label}</span>
                        </span>
                        {searchQuery.trim() ? (
                          <span className="font-mono text-[10px] theme-text-muted">
                            {matchCount}
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </nav>
              </div>

              <div className="border-t theme-border pt-4 space-y-1.5">
                <div className="flex items-center justify-between px-2.5">
                  <p className="text-xs font-medium theme-text-muted">On this page</p>
                  <span className="font-mono text-[11px] theme-text-muted tabular-nums">
                    {filteredSections.length}
                  </span>
                </div>

                {filteredSections.length === 0 ? (
                  <p className="px-2.5 text-xs theme-text-muted py-1">No matching sections.</p>
                ) : (
                  <ol className="space-y-0.5">
                    {filteredSections.map((sec) => {
                      const isActive = activeSectionId === sec.id;
                      return (
                        <li key={sec.id}>
                          <button
                            type="button"
                            onClick={() => handleScrollToSection(sec.id)}
                            className={`w-full rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors ${
                              isActive
                                ? 'theme-surface font-medium theme-text-primary'
                                : 'theme-text-secondary theme-hover'
                            }`}
                          >
                            <span className="line-clamp-1">{sec.heading}</span>
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                )}
              </div>

              <div className="border-t theme-border pt-4 space-y-2.5 px-2.5">
                <div className="flex items-center justify-between text-xs theme-text-secondary">
                  <span>Agreed version</span>
                  <span className="font-mono text-[11px] theme-text-primary">
                    {agreedToTermsVersion}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={openCookieModal}
                  className="w-full h-9 inline-flex items-center justify-center gap-2 rounded-lg border theme-border theme-elevated theme-hover px-3 text-xs font-medium theme-text-primary"
                >
                  <Cookie className="h-3.5 w-3.5 shrink-0 theme-text-secondary" strokeWidth={1.75} />
                  <span>Cookie preferences</span>
                </button>
              </div>
            </div>
          </aside>

          <main className="lg:col-span-8 xl:col-span-9">
            <article className="mx-auto max-w-3xl space-y-6 pb-16">
              <header className="space-y-3 border-b theme-border pb-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-xs font-mono theme-text-muted tabular-nums">
                    Version {activeDocument.version} · Updated {activeDocument.effectiveDate}
                  </p>

                  <button
                    type="button"
                    onClick={handleAcknowledgeVersion}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-3 font-mono text-[11px] font-medium theme-text-primary print:hidden"
                  >
                    <CheckCircle2
                      className="h-3.5 w-3.5 shrink-0"
                      style={{ color: 'var(--status-read)' }}
                      strokeWidth={1.75}
                    />
                    <span>
                      {acknowledgedNotice
                        ? `Recorded ${activeDocument.version}`
                        : `Acknowledge ${activeDocument.version}`}
                    </span>
                  </button>
                </div>

                <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-[-0.02em] theme-text-primary">
                  {activeDocument.title}
                </h1>

                <p className="text-sm theme-text-secondary leading-relaxed">
                  Plain-language overview and binding operational clauses for Pryzmium Workspace.
                </p>
              </header>

              <section
                aria-label="Summary"
                className="rounded-xl border theme-border theme-surface p-5 space-y-3"
              >
                <h2 className="text-xs font-semibold theme-text-primary">Summary</h2>
                <ul className="space-y-2 text-sm theme-text-secondary leading-relaxed list-disc pl-4">
                  {activeDocument.summary.map((point, index) => (
                    <li key={index}>{renderHighlightedText(point, searchQuery)}</li>
                  ))}
                </ul>
              </section>

              {filteredSections.length === 0 ? (
                <section className="rounded-xl border theme-border theme-elevated p-8 text-center space-y-2.5">
                  <ShieldAlert className="mx-auto h-5 w-5 theme-text-muted" strokeWidth={1.75} />
                  <h2 className="text-sm font-semibold theme-text-primary">
                    No clauses matched &ldquo;{searchQuery}&rdquo;
                  </h2>
                  <p className="text-xs theme-text-secondary">
                    Clear your search or switch to another document tab.
                  </p>
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="inline-flex h-9 items-center justify-center rounded-lg theme-btn-primary px-4 text-xs font-medium"
                  >
                    Reset search
                  </button>
                </section>
              ) : (
                <div className="divide-y theme-border">
                  {filteredSections.map((section) => (
                    <section
                      key={section.id}
                      id={section.id}
                      className="scroll-mt-28 py-6 first:pt-2 space-y-3"
                    >
                      <h2 className="font-display text-base sm:text-lg font-semibold theme-text-primary">
                        {renderHighlightedText(section.heading, searchQuery)}
                      </h2>
                      <div className="theme-text-secondary leading-relaxed space-y-3 text-sm">
                        {section.content.map((paragraph, pIdx) => (
                          <p key={pIdx}>{renderHighlightedText(paragraph, searchQuery)}</p>
                        ))}
                      </div>
                    </section>
                  ))}
                </div>
              )}

              <footer className="border-t theme-border pt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs theme-text-secondary">
                <div>
                  <p className="font-medium theme-text-primary">
                    Need to manage data retention or OAuth permissions?
                  </p>
                  <p className="mt-0.5">
                    Use Data Controls in Profile or adjust your Cookie Preferences anytime.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleReturnHome}
                  className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg theme-btn-primary px-4 text-xs font-medium shrink-0 print:hidden"
                >
                  <ArrowLeft className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Return to workspace</span>
                </button>
              </footer>
            </article>
          </main>
        </div>
      </div>
    </div>
  );
}
