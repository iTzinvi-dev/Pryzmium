import {
  AlertCircle,
  AlertTriangle,
  Calendar,
  CheckCircle2,
  CheckSquare,
  Code2,
  Contact,
  FileSpreadsheet,
  FileText,
  FolderSearch,
  Github,
  Globe,
  Link2,
  Link2Off,
  Mail,
  MapPin,
  MessageSquare,
  NotebookPen,
  RefreshCw,
  StickyNote,
  Terminal,
  Youtube
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { getFirebaseIdToken } from '../lib/firebase/client.ts';
import { ConnectorId, ToolInfo } from '../types/agent.ts';

const TOKEN_CONNECTORS = ['github', 'notion', 'slack', 'outlook'] as const;
type TokenConnectorId = (typeof TOKEN_CONNECTORS)[number];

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
  uid,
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
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'google_oauth' | 'skills' | 'apps'>('all');
  const [tokenStatus, setTokenStatus] = useState<Record<TokenConnectorId, boolean>>({
    github: false,
    notion: false,
    slack: false,
    outlook: false
  });
  const [tokenDrafts, setTokenDrafts] = useState<Record<TokenConnectorId, string>>({
    github: '',
    notion: '',
    slack: '',
    outlook: ''
  });
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({});
  const pausedConnectors = useRef(new Set<string>());
  const toggleConnectorRef = useRef(onToggleConnector);
  toggleConnectorRef.current = onToggleConnector;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const headers: Record<string, string> = {};
        const idToken = await getFirebaseIdToken();
        if (idToken) headers['X-Firebase-Id-Token'] = idToken;
        const res = await fetch(`/api/connections/tokens?uid=${encodeURIComponent(uid)}`, {
          credentials: 'same-origin',
          headers
        });
        const data = (await res.json().catch(() => ({}))) as { tokens?: Record<TokenConnectorId, boolean> };
        if (!cancelled && data.tokens) {
          setTokenStatus(data.tokens);
          for (const provider of TOKEN_CONNECTORS) {
            if (data.tokens[provider] && !pausedConnectors.current.has(provider)) {
              toggleConnectorRef.current(provider, true);
            }
          }
        }
      } catch {
        return;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [uid]);

  const saveToken = async (provider: TokenConnectorId) => {
    const token = tokenDrafts[provider].trim();
    if (token.length < 8) {
      setStatusFeedback({ type: 'error', message: 'Paste a valid access token before connecting.' });
      return;
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const idToken = await getFirebaseIdToken();
    if (idToken) headers['X-Firebase-Id-Token'] = idToken;
    const res = await fetch('/api/connections/tokens', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({ uid, provider, token })
    });
    const data = (await res.json().catch(() => ({}))) as { tokens?: Record<TokenConnectorId, boolean>; error?: string };
    if (!res.ok) {
      setStatusFeedback({ type: 'error', message: data.error || 'Unable to save connector token.' });
      return;
    }
    if (data.tokens) setTokenStatus(data.tokens);
    setTokenDrafts((prev) => ({ ...prev, [provider]: '' }));
    pausedConnectors.current.delete(provider);
    onToggleConnector(provider, true);
    setStatusFeedback({ type: 'success', message: `${provider} token saved.` });
  };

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
    category: 'google_oauth' | 'skills' | 'apps';
    subtitle: string;
    scopes: string[];
    icon: typeof Mail;
    requiresGoogleOAuth: boolean;
    requiresToken?: boolean;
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
      id: 'sheets',
      title: 'Google Sheets',
      category: 'google_oauth',
      subtitle: 'Read spreadsheet ranges and update cells with approval.',
      scopes: ['spreadsheets'],
      icon: FileSpreadsheet,
      requiresGoogleOAuth: true
    },
    {
      id: 'keep',
      title: 'Google Keep',
      category: 'google_oauth',
      subtitle: 'List Keep notes and create new notes with approval.',
      scopes: ['keep'],
      icon: StickyNote,
      requiresGoogleOAuth: true
    },
    {
      id: 'contacts',
      title: 'Google Contacts',
      category: 'google_oauth',
      subtitle: 'Search contacts by name, email, or phone number.',
      scopes: ['contacts.readonly'],
      icon: Contact,
      requiresGoogleOAuth: true
    },
    {
      id: 'youtube',
      title: 'YouTube',
      category: 'google_oauth',
      subtitle: 'Search YouTube videos and return titles, channels, and links.',
      scopes: ['youtube.readonly'],
      icon: Youtube,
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
    },
    {
      id: 'code',
      title: 'Coding Workspace',
      category: 'skills',
      subtitle: 'Search, read, edit, and verify files in the per-user coding workspace.',
      scopes: ['workspace.code'],
      icon: Code2,
      requiresGoogleOAuth: false
    },
    {
      id: 'github',
      title: 'GitHub',
      category: 'apps',
      subtitle: 'Search repositories, list issues, and create issues with approval.',
      scopes: ['repo'],
      icon: Github,
      requiresGoogleOAuth: false,
      requiresToken: true
    },
    {
      id: 'notion',
      title: 'Notion',
      category: 'apps',
      subtitle: 'Search pages and create pages with approval.',
      scopes: ['read', 'write'],
      icon: FileText,
      requiresGoogleOAuth: false,
      requiresToken: true
    },
    {
      id: 'slack',
      title: 'Slack',
      category: 'apps',
      subtitle: 'List channels, read messages, and post with approval.',
      scopes: ['channels:read', 'chat:write'],
      icon: MessageSquare,
      requiresGoogleOAuth: false,
      requiresToken: true
    },
    {
      id: 'outlook',
      title: 'Outlook',
      category: 'apps',
      subtitle: 'Search mail, list calendar events, and send mail with approval.',
      scopes: ['Mail.Read', 'Mail.Send', 'Calendars.Read'],
      icon: Mail,
      requiresGoogleOAuth: false,
      requiresToken: true
    }
  ];

  const activeCount = connectorDefinitions.filter((c) =>
    c.alwaysOn
      ? true
      : c.requiresGoogleOAuth
        ? hasGoogleToken && connectedProviders.includes(c.id)
        : c.requiresToken
          ? tokenStatus[c.id as TokenConnectorId] && connectedProviders.includes(c.id)
          : connectedProviders.includes(c.id)
  ).length;
  const needsAccessCount = connectorDefinitions.filter(
    (c) => (c.requiresGoogleOAuth && !hasGoogleToken) || (c.requiresToken && !tokenStatus[c.id as TokenConnectorId])
  ).length;

  const visibleConnectors = connectorDefinitions.filter((c) =>
    categoryFilter === 'all' ? true : c.category === categoryFilter
  );

  return (
    <div className="mx-auto max-w-5xl px-4 sm:px-6 md:px-8 py-8 sm:py-10 space-y-7">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-2">
          <p className="page-kicker">Integrations</p>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-[-0.03em] theme-text-primary">
            Connectors
          </h1>
          <p className="text-sm theme-text-muted max-w-xl leading-relaxed">
            See what is connected, what still needs permission, and which tools can write only after you approve.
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
              { id: 'all', label: `All (${connectorDefinitions.length})` },
              { id: 'google_oauth', label: `Google Workspace (${connectorDefinitions.filter((c) => c.category === 'google_oauth').length})` },
              { id: 'skills', label: `Built-in (${connectorDefinitions.filter((c) => c.category === 'skills').length})` },
              { id: 'apps', label: `Apps (${connectorDefinitions.filter((c) => c.category === 'apps').length})` }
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

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {visibleConnectors.map((conn) => {
          const Icon = conn.icon;
          const isMissingOAuth = conn.requiresGoogleOAuth && !hasGoogleToken;
          const isMissingToken = Boolean(conn.requiresToken && !tokenStatus[conn.id as TokenConnectorId]);
          const isEnabled =
            conn.alwaysOn ||
            (conn.requiresGoogleOAuth
              ? hasGoogleToken && connectedProviders.includes(conn.id)
              : conn.requiresToken
                ? tokenStatus[conn.id as TokenConnectorId] && connectedProviders.includes(conn.id)
                : connectedProviders.includes(conn.id));
          const connectorTools = tools.filter((t) => t.connector === conn.id);

          return (
            <article
              key={conn.id}
              className="rounded-2xl border theme-border theme-surface p-5 flex flex-col justify-between gap-4"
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
                        ) : isMissingOAuth || isMissingToken ? (
                          <span className="inline-flex items-center gap-1 rounded-full status-pill-waiting px-2 py-0.5 text-[11px] font-medium">
                            <AlertTriangle className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                            <span>{isMissingToken ? 'Needs token' : 'Needs access'}</span>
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
                        } else if (isMissingToken) {
                          return;
                        } else {
                          if (isEnabled) pausedConnectors.current.add(conn.id);
                          else pausedConnectors.current.delete(conn.id);
                          onToggleConnector(conn.id, !isEnabled);
                        }
                      }}
                      className={`h-8 px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        isEnabled
                          ? 'border theme-border theme-elevated theme-text-primary theme-hover'
                          : 'theme-btn-primary'
                      }`}
                    >
                      {isMissingOAuth ? 'Reconnect' : isMissingToken ? 'Add token' : isEnabled ? 'Pause' : 'Enable'}
                    </button>
                  )}
                </div>

                <p className="text-[13.5px] theme-text-muted leading-relaxed">{conn.subtitle}</p>
                {conn.requiresToken && (
                  <div className="flex flex-col gap-2">
                    <input
                      type="password"
                      value={tokenDrafts[conn.id as TokenConnectorId]}
                      onChange={(event) =>
                        setTokenDrafts((prev) => ({
                          ...prev,
                          [conn.id]: event.target.value
                        }))
                      }
                      placeholder={`${conn.title} access token`}
                      className="h-9 w-full rounded-lg border theme-border theme-canvas px-3 text-xs theme-text-primary"
                    />
                    <button
                      type="button"
                      onClick={() => void saveToken(conn.id as TokenConnectorId)}
                      className="inline-flex h-8 items-center justify-center rounded-lg theme-btn-primary px-3 text-xs font-medium"
                    >
                      Save token
                    </button>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t theme-border">
                <button
                  type="button"
                  onClick={() =>
                    setExpandedTools((prev) => ({ ...prev, [conn.id]: !prev[conn.id] }))
                  }
                  className="flex w-full items-center justify-between text-xs font-medium theme-text-secondary"
                >
                  <span>{expandedTools[conn.id] ? 'Hide tools' : 'Show tools'}</span>
                  <span className="font-mono theme-text-muted">{connectorTools.length}</span>
                </button>
                {expandedTools[conn.id] && (
                  <div className="mt-3 space-y-2">
                    <p className="text-[11px] theme-text-muted">{conn.scopes.join(' · ')}</p>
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
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
