import {
  AlertTriangle,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Compass,
  Cpu,
  Database,
  Globe,
  Loader2,
  RefreshCw,
  Square,
  Wrench,
  XCircle
} from 'lucide-react';
import { ReactElement, useEffect, useMemo, useState } from 'react';
import type {
  AgentActivityPhase,
  AgentActivityRunDoc,
  AgentActivityStep
} from '../types/agent.ts';

interface LiveActivityProps {
  mode: 'live';
  run: AgentActivityRunDoc;
  cloudSynced?: boolean;
  onStop: () => void;
}

interface CompletedActivityProps {
  mode: 'completed';
  steps: AgentActivityStep[];
  thinkingSummary?: string;
  totalDurationMs?: number;
  modelLabel?: string;
  defaultExpanded?: boolean;
}

export type AgentActivityTimelineProps = LiveActivityProps | CompletedActivityProps;

const SECRET_MODEL_OR_PROVIDER_RE =
  /\b(gemini|groq|openrouter|xkiro|cohere|qwen|deepseek|nemotron|gpt-oss|hydrogen|mistral|codestral|devstral|gemma|llama|command-a|aya|primary:|complexity\s+\d+%|specialist|orchestrator)\b/i;

function sanitizeActivityText(step: AgentActivityStep): { title: string; detail?: string } {
  let title = (step.title || '').trim();
  let detail = step.detail?.trim();

  if (!title || SECRET_MODEL_OR_PROVIDER_RE.test(title)) {
    if (step.phase === 'routing') {
      title = title.replace(/^Routed to\s+/i, '').trim();
      if (!title || SECRET_MODEL_OR_PROVIDER_RE.test(title)) {
        title = step.status === 'running' ? 'Understanding your request' : 'Request analyzed';
      }
    } else if (step.phase === 'thinking') {
      title = step.status === 'running' ? 'Thinking through the request' : 'Finished reasoning';
    } else if (step.phase === 'model_call') {
      title = step.status === 'running' ? 'Drafting response' : 'Drafted response';
    } else if (step.phase === 'failover') {
      title = 'Retrying step';
    } else if (step.phase === 'grounding') {
      title = step.status === 'running' ? 'Searching live web sources' : 'Live web search completed';
    } else if (step.phase === 'completed') {
      title = 'Response ready';
    }
  } else if (step.phase === 'routing') {
    title = title.replace(/^Routed to\s+/i, '').trim() || 'Request analyzed';
  }

  if (detail) {
    const cleanedParts = detail
      .split('·')
      .map((part) => part.trim())
      .filter((part) => part && !SECRET_MODEL_OR_PROVIDER_RE.test(part) && !/\//.test(part));
    detail = cleanedParts.length > 0 ? cleanedParts.join(' · ') : undefined;
  }

  return { title, detail };
}

function formatElapsedSeconds(ms: number): string {
  const safeMs = Math.max(0, ms);
  if (safeMs < 1000) {
    return `${Math.round(safeMs)}ms`;
  }
  const seconds = safeMs / 1000;
  return `${seconds.toFixed(1)}s`;
}

function formatThoughtDurationLabel(ms: number, hasThinking: boolean): string {
  const safeMs = Math.max(100, ms);
  const seconds = safeMs / 1000;
  const formatted = seconds < 1 ? `${Math.round(safeMs)}ms` : `${seconds.toFixed(1)}s`;
  return hasThinking ? `Thought for ${formatted}` : `Worked for ${formatted}`;
}

function renderStepStatusPill(status: AgentActivityStep['status']): ReactElement {
  if (status === 'running') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full status-pill-neutral px-2 py-0.5 text-[11px] font-medium shrink-0">
        <Loader2 className="h-2.5 w-2.5 animate-spin shrink-0" strokeWidth={2} />
        <span>Running</span>
      </span>
    );
  }
  if (status === 'error') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full status-pill-failed px-2 py-0.5 text-[11px] font-medium shrink-0">
        <XCircle className="h-2.5 w-2.5 shrink-0" strokeWidth={2} />
        <span>Failed</span>
      </span>
    );
  }
  if (status === 'warning') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full status-pill-waiting px-2 py-0.5 text-[11px] font-medium shrink-0">
        <AlertTriangle className="h-2.5 w-2.5 shrink-0" strokeWidth={2} />
        <span>Warning</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full status-pill-success px-2 py-0.5 text-[11px] font-medium shrink-0">
      <Check className="h-2.5 w-2.5 shrink-0" strokeWidth={2} />
      <span>Done</span>
    </span>
  );
}

function renderPhaseIcon(phase: AgentActivityPhase, status: AgentActivityStep['status']): ReactElement {
  if (status === 'running') {
    return (
      <Loader2
        className="h-3.5 w-3.5 animate-spin shrink-0 theme-accent-text"
        strokeWidth={1.75}
      />
    );
  }
  if (status === 'error') {
    return (
      <XCircle
        className="h-3.5 w-3.5 shrink-0 status-text-downtime"
        strokeWidth={1.75}
      />
    );
  }
  if (status === 'warning') {
    return (
      <AlertTriangle
        className="h-3.5 w-3.5 shrink-0 status-text-warning"
        strokeWidth={1.75}
      />
    );
  }

  switch (phase) {
    case 'routing':
      return <Compass className="h-3.5 w-3.5 shrink-0 theme-text-muted" strokeWidth={1.75} />;
    case 'memory':
      return <Database className="h-3.5 w-3.5 shrink-0 theme-text-muted" strokeWidth={1.75} />;
    case 'grounding':
      return <Globe className="h-3.5 w-3.5 shrink-0 theme-text-muted" strokeWidth={1.75} />;
    case 'thinking':
      return <Brain className="h-3.5 w-3.5 shrink-0 theme-text-secondary" strokeWidth={1.75} />;
    case 'model_call':
      return <Cpu className="h-3.5 w-3.5 shrink-0 theme-text-muted" strokeWidth={1.75} />;
    case 'failover':
      return <RefreshCw className="h-3.5 w-3.5 shrink-0 status-text-warning" strokeWidth={1.75} />;
    case 'tool_call':
      return <Wrench className="h-3.5 w-3.5 shrink-0 theme-text-secondary" strokeWidth={1.75} />;
    case 'completed':
      return <Check className="h-3.5 w-3.5 shrink-0 status-text-active" strokeWidth={1.75} />;
    case 'error':
      return <XCircle className="h-3.5 w-3.5 shrink-0 status-text-downtime" strokeWidth={1.75} />;
    default:
      return <Check className="h-3.5 w-3.5 shrink-0 status-text-active" strokeWidth={1.75} />;
  }
}

function computeTotalDurationMs(steps: AgentActivityStep[], fallbackMs?: number): number {
  if (typeof fallbackMs === 'number' && Number.isFinite(fallbackMs) && fallbackMs > 0) {
    return fallbackMs;
  }
  if (steps.length === 0) return 0;
  const firstTs = steps[0]?.timestampMs || 0;
  const lastStep = steps[steps.length - 1];
  const lastTs = lastStep?.timestampMs || firstTs;
  const span = Math.max(0, lastTs - firstTs);
  if (span > 0) return span;
  return steps.reduce((sum, step) => sum + (step.durationMs || 0), 0);
}

function StepTimelineList({
  steps,
  thinkingSummary,
  showThinkingBlock
}: {
  steps: AgentActivityStep[];
  thinkingSummary?: string;
  showThinkingBlock: boolean;
}): ReactElement {
  const displaySteps = useMemo(() => {
    const filtered = steps.filter((step) => step.phase !== 'completed' || steps.length === 1);
    return filtered.length > 0 ? filtered : steps;
  }, [steps]);

  const combinedThinking = useMemo(() => {
    if (thinkingSummary && thinkingSummary.trim()) {
      return thinkingSummary.trim();
    }
    const excerpts = steps
      .map((s) => s.thinkingExcerpt?.trim())
      .filter((txt): txt is string => Boolean(txt));
    return excerpts.join('\n\n');
  }, [steps, thinkingSummary]);

  return (
    <div className="space-y-3">
      <ol className="relative space-y-2.5">
        {displaySteps.map((step, idx) => {
          const isLast = idx === displaySteps.length - 1;
          const { title, detail } = sanitizeActivityText(step);
          const durationLabel =
            typeof step.durationMs === 'number' && step.durationMs > 0
              ? formatElapsedSeconds(step.durationMs)
              : null;

          return (
            <li key={step.id} className="relative flex items-start gap-2.5 text-xs">
              {!isLast && (
                <span
                  aria-hidden="true"
                  className="absolute left-[6.5px] top-5 bottom-[-10px] w-px"
                  style={{ backgroundColor: 'var(--border-hairline)' }}
                />
              )}
              <span className="mt-0.5 flex h-3.5 w-3.5 items-center justify-center shrink-0">
                {renderPhaseIcon(step.phase, step.status)}
              </span>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`text-[13px] font-medium leading-snug ${
                      step.status === 'running'
                        ? 'theme-text-primary'
                        : step.status === 'error'
                          ? 'status-text-downtime'
                          : 'theme-text-primary'
                    }`}
                  >
                    {title}
                  </span>
                  <div className="flex items-center gap-2 shrink-0">
                    {durationLabel && (
                      <span className="text-[11px] font-mono theme-text-muted tabular-nums">
                        {durationLabel}
                      </span>
                    )}
                    {renderStepStatusPill(step.status)}
                  </div>
                </div>

                {detail && (
                  <p className="text-xs theme-text-muted leading-relaxed break-words">
                    {detail}
                  </p>
                )}

                {!showThinkingBlock && step.thinkingExcerpt && (
                  <div
                    className="mt-1.5 pl-2.5 border-l text-xs font-mono theme-text-secondary leading-relaxed whitespace-pre-wrap break-words max-h-28 overflow-y-auto"
                    style={{ borderColor: 'var(--border-hairline)' }}
                  >
                    {step.thinkingExcerpt}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {showThinkingBlock && combinedThinking && (
        <div className="pt-2.5 border-t theme-border space-y-1.5">
          <p className="text-xs font-medium theme-text-muted">Reasoning notes</p>
          <div
            className="pl-3 border-l text-xs font-mono theme-text-secondary leading-relaxed whitespace-pre-wrap break-words max-h-60 overflow-y-auto"
            style={{ borderColor: 'var(--border-hairline)' }}
          >
            {combinedThinking}
          </div>
        </div>
      )}
    </div>
  );
}

export function AgentActivityTimeline(props: AgentActivityTimelineProps): ReactElement | null {
  if (props.mode === 'live') {
    return <LiveAgentActivityPanel {...props} />;
  }
  return <CompletedAgentActivityDisclosure {...props} />;
}

function LiveAgentActivityPanel({
  run,
  onStop
}: LiveActivityProps): ReactElement {
  const [expanded, setExpanded] = useState(true);
  const [elapsedMs, setElapsedMs] = useState(() => Math.max(0, Date.now() - run.startedAtMs));

  useEffect(() => {
    setElapsedMs(Math.max(0, Date.now() - run.startedAtMs));
    const timer = window.setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - run.startedAtMs));
    }, 120);
    return () => window.clearInterval(timer);
  }, [run.startedAtMs, run.runId]);

  const activeStep = useMemo(() => {
    for (let i = run.steps.length - 1; i >= 0; i--) {
      if (run.steps[i]?.status === 'running') {
        return run.steps[i];
      }
    }
    return run.steps[run.steps.length - 1];
  }, [run.steps]);

  const headline = activeStep ? sanitizeActivityText(activeStep).title : 'Working on your request…';
  const stepCount = run.steps.length;

  return (
    <section
      aria-label="Live AI activity"
      aria-live="polite"
      className="rounded-xl border theme-border-strong theme-surface overflow-hidden"
    >
      <div className="px-4 py-2.5 flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          aria-expanded={expanded}
          className="flex items-center gap-2 min-w-0 flex-1 text-left group"
        >
          <span
            className={`h-2 w-2 rounded-full shrink-0 ${
              run.status === 'running' ? 'status-dot-active' : 'status-dot-downtime'
            }`}
            title={run.status === 'running' ? 'Running' : 'Not running'}
            aria-label={run.status === 'running' ? 'Running' : 'Not running'}
          />
          <Loader2
            className="h-4 w-4 animate-spin shrink-0 theme-accent-text"
            strokeWidth={1.75}
          />
          <span className="text-[13.5px] font-medium theme-text-primary truncate">{headline}</span>
          <span className="text-xs font-mono theme-text-muted tabular-nums shrink-0">
            {formatElapsedSeconds(elapsedMs)}
            {stepCount > 0 ? ` · ${stepCount} ${stepCount === 1 ? 'step' : 'steps'}` : ''}
          </span>
          <span className="theme-text-muted group-hover:theme-text-primary transition-colors shrink-0">
            {expanded ? (
              <ChevronDown className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <ChevronRight className="h-4 w-4" strokeWidth={1.75} />
            )}
          </span>
        </button>

        <button
          type="button"
          onClick={onStop}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-3 text-xs font-medium theme-text-primary whitespace-nowrap shrink-0"
        >
          <Square className="h-3 w-3 status-text-downtime" strokeWidth={1.75} />
          <span>Stop</span>
        </button>
      </div>

      {expanded && (
        <div className="border-t theme-border theme-canvas px-4 py-3">
          {run.steps.length > 0 ? (
            <StepTimelineList
              steps={run.steps}
              thinkingSummary={run.thinkingSummary}
              showThinkingBlock={false}
            />
          ) : (
            <div className="flex items-center gap-2 text-xs theme-text-muted">
              <Compass className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
              <span>Preparing workspace context…</span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function CompletedAgentActivityDisclosure({
  steps,
  thinkingSummary,
  totalDurationMs,
  defaultExpanded = false
}: CompletedActivityProps): ReactElement | null {
  const [expanded, setExpanded] = useState(defaultExpanded);

  const hasThinking = useMemo(() => {
    if (thinkingSummary && thinkingSummary.trim().length > 0) return true;
    return steps.some((step) => Boolean(step.thinkingExcerpt && step.thinkingExcerpt.trim()));
  }, [steps, thinkingSummary]);

  const meaningfulStepCount = useMemo(() => {
    const nonTerminal = steps.filter((s) => s.phase !== 'completed');
    return nonTerminal.length > 0 ? nonTerminal.length : steps.length;
  }, [steps]);

  const hasErrorStep = useMemo(() => steps.some((s) => s.status === 'error'), [steps]);

  if (steps.length === 0 && !hasThinking) {
    return null;
  }

  const computedDuration = computeTotalDurationMs(steps, totalDurationMs);
  const summaryLabel = formatThoughtDurationLabel(computedDuration, hasThinking);

  return (
    <div className="mt-3 mb-2">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full flex items-center justify-between gap-2 rounded-lg border theme-border theme-canvas theme-hover px-3.5 py-2 text-left text-xs"
      >
        <div className="flex items-center gap-2 min-w-0">
          <Brain className="h-3.5 w-3.5 shrink-0 theme-text-muted" strokeWidth={1.75} />
          <span className="font-medium theme-text-secondary truncate">{summaryLabel}</span>
          <span className="text-[11px] font-mono theme-text-muted tabular-nums shrink-0">
            · {meaningfulStepCount} {meaningfulStepCount === 1 ? 'step' : 'steps'}
          </span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
              hasErrorStep ? 'status-pill-waiting' : 'status-pill-success'
            }`}
          >
            {hasErrorStep ? (
              <>
                <AlertTriangle className="h-2.5 w-2.5 shrink-0" strokeWidth={2} />
                <span>Partial</span>
              </>
            ) : (
              <>
                <Check className="h-2.5 w-2.5 shrink-0" strokeWidth={2} />
                <span>Done</span>
              </>
            )}
          </span>
          <span className="theme-text-muted">
            {expanded ? (
              <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.75} />
            ) : (
              <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            )}
          </span>
        </div>
      </button>

      {expanded && (
        <div className="mt-1.5 rounded-lg border theme-border theme-canvas px-4 py-3">
          <StepTimelineList
            steps={steps}
            thinkingSummary={thinkingSummary}
            showThinkingBlock={true}
          />
        </div>
      )}
    </div>
  );
}
