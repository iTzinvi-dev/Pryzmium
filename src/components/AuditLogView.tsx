import { AlertTriangle, CheckCircle2, Clock, Search, ShieldCheck, XCircle } from 'lucide-react';
import { useState } from 'react';
import { AuditLogDoc, RiskLevel } from '../types/agent.ts';

interface AuditLogViewProps {
  logs: AuditLogDoc[];
}

function formatRiskLabel(risk: RiskLevel): string {
  if (risk === 'read') return 'Read';
  if (risk === 'write') return 'Write';
  return 'Destructive';
}

function renderStatusPill(status: string) {
  switch (status) {
    case 'success':
    case 'executed':
      return (
        <span className="inline-flex items-center gap-1 rounded-full status-pill-success px-2.5 py-0.5 text-xs font-medium">
          <CheckCircle2 className="h-3 w-3 shrink-0" strokeWidth={1.75} />
          <span>Completed</span>
        </span>
      );
    case 'paused_for_confirm':
      return (
        <span className="inline-flex items-center gap-1 rounded-full status-pill-waiting px-2.5 py-0.5 text-xs font-medium">
          <Clock className="h-3 w-3 shrink-0" strokeWidth={1.75} />
          <span>Waiting approval</span>
        </span>
      );
    case 'rejected':
      return (
        <span className="inline-flex items-center gap-1 rounded-full status-pill-failed px-2.5 py-0.5 text-xs font-medium">
          <XCircle className="h-3 w-3 shrink-0" strokeWidth={1.75} />
          <span>Rejected</span>
        </span>
      );
    case 'failed':
    case 'error':
      return (
        <span className="inline-flex items-center gap-1 rounded-full status-pill-failed px-2.5 py-0.5 text-xs font-medium">
          <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={1.75} />
          <span>Failed</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center rounded-full status-pill-neutral px-2.5 py-0.5 text-xs font-medium">
          {status.replace(/_/g, ' ')}
        </span>
      );
  }
}

export function AuditLogView({ logs }: AuditLogViewProps) {
  const [riskFilter, setRiskFilter] = useState<'all' | RiskLevel>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredLogs = logs.filter((entry) => {
    if (riskFilter !== 'all' && entry.risk !== riskFilter) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        entry.toolName.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.status.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 md:px-8 py-8 sm:py-10 space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <p className="page-kicker">Activity</p>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-[-0.03em] theme-text-primary">
            Audit log
          </h1>
          <p className="text-sm theme-text-muted max-w-xl leading-relaxed">
            Metadata-only record of every tool call, approval pause, and execution result. Raw email and file bodies are never stored.
          </p>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border theme-border theme-subtle p-1 max-w-full">
          {(['all', 'read', 'write', 'destructive'] as const).map((level) => (
            <button
              key={level}
              type="button"
              onClick={() => setRiskFilter(level)}
              className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                riskFilter === level
                  ? 'theme-btn-primary'
                  : 'theme-text-secondary theme-hover'
              }`}
            >
              {level === 'all' ? 'All' : formatRiskLabel(level)}
            </button>
          ))}
        </div>
      </header>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 theme-text-muted"
            strokeWidth={1.75}
          />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search tools or summaries"
            aria-label="Search audit log"
            className="h-9 w-full rounded-lg border theme-border theme-surface pl-9 pr-3 text-base md:text-sm theme-text-primary placeholder:theme-text-muted focus:outline-none"
          />
        </div>

        <p className="text-xs font-mono theme-text-muted tabular-nums">
          {filteredLogs.length} of {logs.length} {logs.length === 1 ? 'record' : 'records'}
        </p>
      </div>

      {filteredLogs.length === 0 ? (
        <div className="rounded-xl border theme-border theme-surface py-12 px-6 text-center space-y-2">
          <ShieldCheck className="mx-auto h-6 w-6 theme-text-muted" strokeWidth={1.5} />
          <h2 className="text-base font-semibold theme-text-primary">No matching records</h2>
          <p className="text-sm theme-text-muted max-w-md mx-auto leading-relaxed">
            Tool calls from your workspace sessions appear here automatically once executed.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border theme-border theme-surface">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b theme-border theme-subtle theme-text-secondary">
                <th className="py-2.5 px-4 font-medium">Tool</th>
                <th className="py-2.5 px-4 font-medium">Risk</th>
                <th className="py-2.5 px-4 font-medium">Status</th>
                <th className="py-2.5 px-4 font-medium">Summary</th>
                <th className="py-2.5 px-4 font-medium text-right">Duration</th>
              </tr>
            </thead>
            <tbody className="divide-y theme-border">
              {filteredLogs.map((log) => (
                <tr key={log.logId} className="theme-hover">
                  <td className="py-3 px-4 font-mono theme-text-primary whitespace-nowrap">
                    {log.toolName}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
                        log.risk === 'read'
                          ? 'status-pill-success'
                          : log.risk === 'write'
                            ? 'status-pill-waiting'
                            : 'status-pill-failed'
                      }`}
                    >
                      {formatRiskLabel(log.risk)}
                    </span>
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {renderStatusPill(log.status)}
                  </td>
                  <td
                    className="py-3 px-4 text-[13px] theme-text-secondary max-w-lg truncate"
                    title={log.summary}
                  >
                    {log.summary}
                  </td>
                  <td className="py-3 px-4 font-mono theme-text-muted text-right tabular-nums whitespace-nowrap">
                    {log.durationMs}ms
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
