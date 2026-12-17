import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CheckSquare,
  FileText,
  FolderSearch,
  Globe,
  Link2,
  Link2Off,
  Mail,
  MapPin,
  NotebookPen,
  RefreshCw,
  Terminal
} from 'lucide-react';
import { useState } from 'react';
import { ConnectorId, ToolInfo } from '../types/agent.ts';

interface ConnectionsViewProps {
  uid: string;
  hasGoogleToken: boolean;
  connectedProviders: ConnectorId[];
  tools: ToolInfo[];
  onConnectGoogleWorkspace: () => Promise<void>;
  onToggleConnector: (connector: ConnectorId, enabled: boolean) => void;
  onDisconnectAllGoogle: () => Promise<void>;
}

export function ConnectionsView({
  hasGoogleToken,
  connectedProviders,
  tools,
  onConnectGoogleWorkspace,
  onToggleConnector,
  onDisconnectAllGoogle
}: ConnectionsViewProps) {
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'google_oauth' | 'skills'>('all');

  const handleConnectClick = async () => {
    setConnecting(true);
    setStatusFeedback(null);
    try {
      await onConnectGoogleWorkspace();
      setStatusFeedback({
        type: 'success',
        message: 'Google Workspace integrations authorized and ready.'
      });
    } catch (err) {
      setStatusFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to connect Google Workspace.'
      });
    } finally {
      setConnecting(false);
    }
  };

  const handleRevokeClick = async () => {
    setDisconnecting(true);
    setStatusFeedback(null);
    try {
      await onDisconnectAllGoogle();
      setStatusFeedback({
        type: 'success',
        message: 'Disconnected Google Workspace apps.'
      });
    } catch (err) {
      setStatusFeedback({
        type: 'error',
        message:
          err instanceof Error ? err.message : 'Failed to disconnect Google Workspace.'
      });
    } finally {
      setDisconnecting(false);
    }
  };

  const connectorDefinitions: Array<{
    id: ConnectorId;
    title: string;
    category: 'google_oauth' | 'skills';
    subtitle: string;
    scopes: string[];
    icon: typeof Mail;
    requiresGoogleOAuth: boolean;
    alwaysOn?: boolean;
  }> = [
    {
      id: 'gmail',
      title: 'Gmail',
      category: 'google_oauth',
      subtitle: 'Search headers, read sanitized messages, create drafts, and send confirmed emails.',
      scopes: ['gmail.readonly', 'gmail.compose'],
      icon: Mail,
      requiresGoogleOAuth: true
    },
    {
      id: 'calendar',
      title: 'Google Calendar',
      category: 'google_oauth',
      subtitle: 'List upcoming primary calendar events and schedule confirmed meetings.',
      scopes: ['calendar.events'],
      icon: Calendar,
      requiresGoogleOAuth: true
    },
    {
      id: 'drive',
      title: 'Google Drive',
      category: 'google_oauth',
      subtitle: 'Search files and document metadata across your Google Drive workspace.',
      scopes: ['drive.readonly'],
      icon: FolderSearch,
      requiresGoogleOAuth: true
    },
    {
      id: 'docs',
      title: 'Google Docs',
      category: 'google_oauth',
      subtitle: 'Read paragraph text from Google Docs and create documents with approval.',
      scopes: ['documents'],
      icon: FileText,
      requiresGoogleOAuth: true
    },
    {
      id: 'tasks',
      title: 'Google Tasks',
      category: 'google_oauth',
      subtitle: 'Inspect to-do lists and create tasks with due dates in Google Tasks.',
      scopes: ['tasks'],
      icon: CheckSquare,
      requiresGoogleOAuth: true
    },
    {
      id: 'notes',
      title: 'Workspace Notes',
      category: 'skills',
      subtitle: 'Create, search by tag, and manage private notes in your workspace vault.',
      scopes: ['vault.notes'],
      icon: NotebookPen,
      requiresGoogleOAuth: false
    },
    {
      id: 'maps',
      title: 'Google Maps',
      category: 'skills',
      subtitle: 'Find places, addresses, and local businesses with verified Maps links.',
      scopes: ['maps.grounding'],
      icon: MapPin,
      requiresGoogleOAuth: false
    },
    {
      id: 'search',
      title: 'Google Search',
      category: 'skills',
      subtitle: 'Retrieve live web results with source citation links.',
      scopes: ['search.grounding'],
      icon: Globe,
      requiresGoogleOAuth: false
    },
    {
      id: 'system',
      title: 'Runtime Utilities',
      category: 'skills',
      subtitle: 'Timezone clock checks and HTTPS-only webpage summary fetching.',
      scopes: ['runtime.core'],
      icon: Terminal,
      requiresGoogleOAuth: false,
      alwaysOn: true
    }
  ];

  const activeCount = connectorDefinitions.filter((c) =>
    c.alwaysOn
      ? true
      : c.requiresGoogleOAuth
        ? hasGoogleToken && connectedProviders.includes(c.id)
        : connectedProviders.includes(c.id)
  ).length;
  const needsAccessCount = connectorDefinitions.filter(
    (c) => c.requiresGoogleOAuth && !hasGoogleToken
  ).length;

  const visibleConnectors = connectorDefinitions.filter((c) =>
    categoryFilter === 'all' ? true : c.category === categoryFilter
  );

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 md:px-8 py-6 sm:py-8 space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b theme-border pb-6">
        <div className="space-y-1.5">
          <h1 className="font-display text-2xl font-semibold tracking-[-0.02em] theme-text-primary">
            Connectors
          </h1>
          <p className="text-sm theme-text-muted max-w-xl leading-relaxed">
            Inspect which tools are connected, missing permissions, or inactive. Reconnect Google Workspace with one click.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto shrink-0">
          {hasGoogleToken && (
            <button
              type="button"
              disabled={disconnecting}
              onClick={handleRevokeClick}
              className="inline-flex h-10 sm:h-9 flex-1 sm:flex-initial items-center justify-center gap-2 rounded-lg border theme-border theme-surface theme-hover px-3.5 text-xs font-medium theme-text-primary whitespace-nowrap shrink-0"
            >
              <Link2Off
                className="h-3.5 w-3.5 status-text-downtime"
                strokeWidth={1.75}
              />
              <span>{disconnecting ? 'Disconnecting…' : 'Disconnect Google'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={connecting}
            onClick={handleConnectClick}
            className="inline-flex h-10 sm:h-9 flex-1 sm:flex-initial items-center justify-center gap-2 rounded-lg theme-btn-primary px-4 text-xs font-medium whitespace-nowrap shrink-0"
          >
            {hasGoogleToken ? (
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
            ) : (
              <Link2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            )}
            <span>
              {connecting
                ? 'Authorizing…'
                : hasGoogleToken
                  ? 'Reconnect Google'
                  : 'Connect Google Workspace'}
            </span>
          </button>
        </div>
      </header>

      {statusFeedback && (
        <div
          role={statusFeedback.type === 'error' ? 'alert' : 'status'}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border theme-border theme-surface px-4 py-3 text-sm"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            {statusFeedback.type === 'error' ? (
              <AlertCircle className="h-4 w-4 shrink-0 status-text-downtime" strokeWidth={1.75} />
            ) : (
              <CheckCircle2 className="h-4 w-4 shrink-0 status-text-active" strokeWidth={1.75} />
            )}
            <span className="theme-text-primary">{statusFeedback.message}</span>
          </div>
          {statusFeedback.type === 'error' && (
            <button
              type="button"
              onClick={handleConnectClick}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-3 text-xs font-medium theme-text-primary shrink-0"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 overflow-x-auto no-scrollbar rounded-lg border theme-border theme-subtle p-1 max-w-full">
          {(
            [
              { id: 'all', label: 'All (9)' },
              { id: 'google_oauth', label: 'Google Workspace (5)' },
              { id: 'skills', label: 'Built-in (4)' }
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setCategoryFilter(tab.id)}
              className={`min-h-[34px] rounded-md px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                categoryFilter === tab.id
                  ? 'theme-btn-primary'
                  : 'theme-text-secondary theme-hover'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
          <span className="inline-flex items-center gap-1.5 rounded-full status-pill-success px-2.5 py-0.5 font-medium">
            <span className="h-2 w-2 rounded-full status-dot-active" aria-hidden="true" />
            <span>{activeCount} connected</span>
          </span>
          {needsAccessCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full status-pill-waiting px-2.5 py-0.5 font-medium">
              <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={1.75} />
              <span>{needsAccessCount} need permissions</span>
            </span>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {visibleConnectors.map((conn) => {
          const Icon = conn.icon;
          const isMissingOAuth = conn.requiresGoogleOAuth && !hasGoogleToken;
          const isEnabled =
            conn.alwaysOn ||
            (conn.requiresGoogleOAuth
              ? hasGoogleToken && connectedProviders.includes(conn.id)
              : connectedProviders.includes(conn.id));
          const connectorTools = tools.filter((t) => t.connector === conn.id);

          return (
            <article
              key={conn.id}
              className="rounded-xl border theme-border theme-surface p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Icon
                      className="h-4 w-4 mt-1 shrink-0 theme-text-secondary"
                      strokeWidth={1.75}
                    />
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <h2 className="font-display text-[15px] font-semibold theme-text-primary truncate">
                          {conn.title}
                        </h2>
                        <span
                          className={`h-2 w-2 rounded-full shrink-0 ${
                            isEnabled ? 'status-dot-active' : 'status-dot-downtime'
                          }`}
                          title={isEnabled ? 'Running' : 'Not running'}
                          aria-label={isEnabled ? 'Running' : 'Not running'}
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isEnabled ? (
                          <span className="inline-flex items-center gap-1 rounded-full status-pill-success px-2 py-0.5 text-[11px] font-medium">
                            <CheckCircle2 className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                            <span>{conn.alwaysOn ? 'Built-in' : 'Connected'}</span>
                          </span>
                        ) : isMissingOAuth ? (
                          <span className="inline-flex items-center gap-1 rounded-full status-pill-waiting px-2 py-0.5 text-[11px] font-medium">
                            <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                            <span>Needs access</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full status-pill-neutral px-2 py-0.5 text-[11px] font-medium">
                            Paused
                          </span>
                        )}
                        <span className="text-[11px] font-mono theme-text-muted tabular-nums">
                          {connectorTools.length}{' '}
                          {connectorTools.length === 1 ? 'tool' : 'tools'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {!conn.alwaysOn && (
                    <button
                      type="button"
                      onClick={() => {
                        if (isMissingOAuth) {
                          void handleConnectClick();
                        } else {
                          onToggleConnector(conn.id, !isEnabled);
                        }
                      }}
                      className={`h-8 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        isEnabled
                          ? 'border theme-border theme-elevated theme-text-primary theme-hover'
                          : 'theme-btn-primary'
                      }`}
                    >
                      {isMissingOAuth ? 'Reconnect' : isEnabled ? 'Pause' : 'Enable'}
                    </button>
                  )}
                </div>

                <p className="text-[13.5px] theme-text-muted leading-relaxed">{conn.subtitle}</p>
              </div>

              <div className="space-y-2 pt-3 border-t theme-border">
                <div className="flex items-center justify-between text-[11px] font-mono theme-text-muted">
                  <span>Scopes</span>
                  <span className="truncate max-w-[65%]">{conn.scopes.join(', ')}</span>
                </div>
                <ul className="space-y-1.5">
                  {connectorTools.map((t) => (
                    <li
                      key={t.name}
                      className="flex items-center justify-between gap-2 text-xs font-mono theme-text-primary"
                    >
                      <span className="truncate">{t.name}</span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 font-sans text-[11px] font-medium ${
                          t.risk === 'read'
                            ? 'status-pill-success'
                            : t.risk === 'write'
                              ? 'status-pill-waiting'
                              : 'status-pill-failed'
                        }`}
                      >
                        {t.risk === 'read' ? 'Read' : t.risk === 'write' ? 'Write' : 'Destructive'}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
