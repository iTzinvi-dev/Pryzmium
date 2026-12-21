import { Check, ChevronDown, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ModelInfo } from '../types/agent.ts';

interface ModelSelectorModalProps {
  models: ModelInfo[];
  selectedModelId: string;
  onSelectModel: (modelId: string) => void;
}

export type ModelPurpose = 'Coding' | 'Reasoning' | 'General' | 'Vision';

const PURPOSE_GROUPS: Array<{
  id: ModelPurpose;
  title: string;
}> = [
  { id: 'Coding', title: 'Coding' },
  { id: 'Reasoning', title: 'Reasoning' },
  { id: 'General', title: 'General' },
  { id: 'Vision', title: 'Vision' }
];

export function classifyModelPurpose(model: ModelInfo): ModelPurpose {
  const idLower = `${model.id} ${model.providerModelName} ${model.label}`.toLowerCase();

  if (
    idLower.includes('orchestrator-auto') ||
    idLower.includes('pryzm') ||
    idLower.includes('coder') ||
    idLower.includes('codestral') ||
    idLower.includes('devstral') ||
    idLower.includes('mini-code') ||
    idLower.includes('laguna') ||
    idLower.includes('poolside') ||
    idLower.includes('deepseek-r1-distill-qwen-32b') ||
    idLower.includes('qwen3.6-35b-a3b')
  ) {
    return 'Coding';
  }

  if (
    idLower.includes('vision') ||
    idLower.includes('-vl-') ||
    idLower.includes('whisper') ||
    idLower.includes('gemini-flash-latest') ||
    idLower.includes('omni-plus')
  ) {
    return 'Vision';
  }

  if (
    idLower.includes('reasoning') ||
    idLower.includes('deepseek-r1') ||
    idLower.includes('550b') ||
    idLower.includes('405b') ||
    idLower.includes('397b') ||
    idLower.includes('120b') ||
    idLower.includes('mistral-large') ||
    idLower.includes('mistral-medium') ||
    idLower.includes('qwen3.8-max') ||
    idLower.includes('qwen3.7-max') ||
    idLower.includes('qwen3.6-max') ||
    idLower.includes('qwen3-max') ||
    idLower.includes('qwen3.6-plus')
  ) {
    return 'Reasoning';
  }

  return 'General';
}

export function getModelPerformanceTags(model: ModelInfo): string[] {
  const idLower = `${model.id} ${model.providerModelName} ${model.label}`.toLowerCase();
  const ctxLower = (model.contextWindow || '').toLowerCase();
  const purpose = classifyModelPurpose(model);
  const tags: string[] = [];

  if (
    idLower.includes('flash') ||
    idLower.includes('instant') ||
    idLower.includes('8b') ||
    idLower.includes('9b') ||
    idLower.includes('3b') ||
    idLower.includes('4b') ||
    idLower.includes('mini') ||
    idLower.includes('nano') ||
    idLower.includes('turbo') ||
    model.provider === 'groq'
  ) {
    tags.push('Fast');
  }

  if (
    purpose === 'Reasoning' ||
    idLower.includes('reasoning') ||
    idLower.includes('deepseek-r1') ||
    idLower.includes('max') ||
    idLower.includes('large') ||
    idLower.includes('70b') ||
    idLower.includes('120b') ||
    idLower.includes('397b') ||
    idLower.includes('405b')
  ) {
    tags.push('Reasoning');
  }

  if (
    ctxLower.includes('1m') ||
    ctxLower.includes('256k') ||
    ctxLower.includes('131k') ||
    ctxLower.includes('128k') ||
    idLower.includes('397b') ||
    idLower.includes('405b') ||
    idLower.includes('120b') ||
    idLower.includes('90b') ||
    idLower.includes('80b') ||
    idLower.includes('70b')
  ) {
    tags.push('High Capacity');
  }

  if (purpose === 'Coding' && !tags.includes('Coding')) {
    tags.push('Coding');
  } else if (purpose === 'Vision' && !tags.includes('Vision')) {
    tags.push('Vision');
  }

  if (tags.length === 0) {
    tags.push('Fast', 'High Capacity');
  } else if (tags.length === 1) {
    tags.push(tags[0] === 'Fast' ? 'High Capacity' : 'Fast');
  }

  return tags.slice(0, 3);
}

function getModelOperationalStatus(model: ModelInfo): 'active' | 'downtime' {
  const remaining = model.remaining24h ?? model.dailyLimit24h;
  if (model.providerStatus === 'downtime' || remaining <= 0) {
    return 'downtime';
  }
  return 'active';
}

function formatModelDisplayLabel(label: string): string {
  return label
    .replace(/\s*\(\s*(?:xkiro|free)\s*\)/gi, '')
    .replace(/\s+via\s+xkiro\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function formatModelDescription(text: string): string {
  return text
    .replace(/\s*\(\s*(?:xkiro|free)\s*\)/gi, '')
    .replace(/\s+via\s+xkiro\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function ModelSelectorModal({
  models,
  selectedModelId,
  onSelectModel
}: ModelSelectorModalProps) {
  const [open, setOpen] = useState(false);
  const [activePurpose, setActivePurpose] = useState<'all' | ModelPurpose>('all');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const currentModel =
    models.find((m) => m.id === selectedModelId) ||
    models.find((m) => m.providerModelName === selectedModelId) ||
    models[0];
  const activeCount = models.filter((m) => getModelOperationalStatus(m) === 'active').length;

  const purposeFiltered =
    activePurpose === 'all'
      ? models
      : models.filter((m) => classifyModelPurpose(m) === activePurpose);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredModels = normalizedQuery
    ? purposeFiltered.filter(
        (m) =>
          formatModelDisplayLabel(m.label).toLowerCase().includes(normalizedQuery) ||
          formatModelDescription(m.bestFor).toLowerCase().includes(normalizedQuery) ||
          classifyModelPurpose(m).toLowerCase().includes(normalizedQuery)
      )
    : purposeFiltered;

  const groupedSections = PURPOSE_GROUPS.map((group) => ({
    ...group,
    items: filteredModels.filter((m) => classifyModelPurpose(m) === group.id)
  })).filter((section) => section.items.length > 0);

  const currentModelStatus = currentModel ? getModelOperationalStatus(currentModel) : 'active';
  const isCurrentModelActive = currentModelStatus === 'active';
  const currentRemaining = currentModel
    ? (currentModel.remaining24h ?? currentModel.dailyLimit24h)
    : 0;
  const currentLimit = currentModel?.dailyLimit24h ?? 0;
  const currentModelDisplayName = currentModel
    ? formatModelDisplayLabel(currentModel.label)
    : 'Select model';
  const usageTooltip = currentModel
    ? `${currentModelDisplayName}: ${currentRemaining} of ${currentLimit} messages left today (resets 00:00 UTC)`
    : 'Select an AI model';

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title={usageTooltip}
        aria-label={usageTooltip}
        className="group inline-flex h-9 max-w-full items-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-2.5 text-xs theme-text-primary whitespace-nowrap min-w-0 sm:gap-2 sm:px-3"
      >
        <span
          className={`h-2 w-2 rounded-full shrink-0 ${
            isCurrentModelActive ? 'status-dot-active' : 'status-dot-downtime'
          }`}
          aria-hidden="true"
        />
        <span className="font-medium truncate">{currentModelDisplayName}</span>
        {currentModel && (
          <span className="hidden sm:inline text-xs theme-text-muted tabular-nums">
            · {currentRemaining}/{currentLimit} left
          </span>
        )}
        <ChevronDown className="h-3.5 w-3.5 theme-text-muted shrink-0" strokeWidth={1.75} />
      </button>

      {open &&
        createPortal(
        <div
          className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-6"
          style={{ backgroundColor: 'rgba(15, 15, 16, 0.64)', backdropFilter: 'blur(4px)' }}
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Select model"
        >
          <section
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[85dvh] sm:max-h-[82dvh] flex flex-col rounded-t-xl sm:rounded-xl border theme-border theme-popover overflow-hidden animate-modal-panel pb-[env(safe-area-inset-bottom)] sm:pb-0"
          >
            <div className="sm:hidden pt-3 pb-1 theme-surface">
              <div
                className="w-9 h-1 rounded-full mx-auto"
                style={{ backgroundColor: 'var(--border-strong)' }}
              />
            </div>

            <header className="flex items-center justify-between gap-4 border-b theme-border theme-surface px-5 py-3.5">
              <div className="flex items-baseline gap-3 min-w-0">
                <h2 className="font-display text-base font-semibold theme-text-primary">
                  Models
                </h2>
                <span className="text-xs theme-text-muted tabular-nums truncate">
                  <span className="sm:hidden">{activeCount}/{models.length} available</span>
                  <span className="hidden sm:inline">
                    {activeCount} of {models.length} available · daily quota resets 00:00 UTC
                  </span>
                </span>
              </div>

              <button
                type="button"
                onClick={() => setOpen(false)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg theme-text-secondary theme-hover"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" strokeWidth={1.75} />
              </button>
            </header>

            <nav className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b theme-border theme-subtle px-5 py-2.5">
              <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => setActivePurpose('all')}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    activePurpose === 'all'
                      ? 'theme-btn-primary'
                      : 'theme-text-muted theme-hover'
                  }`}
                >
                  All
                </button>
                {PURPOSE_GROUPS.map((group) => (
                  <button
                    key={group.id}
                    type="button"
                    onClick={() => setActivePurpose(group.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                      activePurpose === group.id
                        ? 'theme-btn-primary'
                        : 'theme-text-muted theme-hover'
                    }`}
                  >
                    {group.title}
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-52">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 theme-text-muted"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search"
                  aria-label="Search models"
                  className="w-full h-8 rounded-lg border theme-border theme-elevated pl-8 pr-7 text-xs theme-text-primary placeholder:theme-text-muted focus:outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 theme-text-muted hover:theme-text-primary"
                    aria-label="Clear search"
                  >
                    <X className="h-3 w-3" strokeWidth={1.75} />
                  </button>
                )}
              </div>
            </nav>

            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
              {groupedSections.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <p className="text-xs theme-text-secondary">
                    No models match your filter.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setActivePurpose('all');
                      setSearchQuery('');
                    }}
                    className="text-xs font-medium underline underline-offset-4 theme-text-primary"
                  >
                    Reset filters
                  </button>
                </div>
              ) : (
                groupedSections.map((section) => (
                  <section key={section.id} className="space-y-2.5">
                    <div className="flex items-center justify-between border-b theme-border pb-1.5">
                      <h3 className="text-xs font-medium theme-text-secondary">
                        {section.title}
                      </h3>
                      <span className="font-mono text-[11px] theme-text-muted tabular-nums">
                        {section.items.length}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {section.items.map((m) => {
                        const isSelected = m.id === selectedModelId;
                        const status = getModelOperationalStatus(m);
                        const isActive = status === 'active';
                        const remaining = m.remaining24h ?? m.dailyLimit24h;

                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => {
                              onSelectModel(m.id);
                              setOpen(false);
                            }}
                            className={`flex flex-col justify-between gap-1.5 rounded-lg border px-3.5 py-3 text-left transition-colors ${
                              isSelected
                                ? 'theme-elevated'
                                : 'theme-surface theme-border theme-hover'
                            } ${!isActive ? 'opacity-55' : ''}`}
                            style={
                              isSelected
                                ? { borderColor: 'var(--accent)' }
                                : undefined
                            }
                          >
                            <div className="flex items-center justify-between gap-2 w-full">
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`h-2 w-2 rounded-full shrink-0 ${
                                    isActive ? 'status-dot-active' : 'status-dot-downtime'
                                  }`}
                                  title={isActive ? 'Running' : 'Offline'}
                                />
                                <span className="text-[14px] font-semibold theme-text-primary truncate">
                                  {formatModelDisplayLabel(m.label)}
                                </span>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <span className="font-mono text-[11px] theme-text-muted tabular-nums">
                                  {m.contextWindow} · {remaining}/{m.dailyLimit24h} left
                                </span>
                                {isSelected && (
                                  <Check
                                    className="h-3.5 w-3.5 shrink-0 theme-accent-text"
                                    strokeWidth={2.25}
                                  />
                                )}
                              </div>
                            </div>

                            <p className="text-[13px] theme-text-muted line-clamp-1 pl-4">
                              {formatModelDescription(m.bestFor)}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                ))
              )}
            </div>
          </section>
        </div>,
        document.body
      )}
    </>
  );
}
