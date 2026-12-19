import { FileCode2, FolderTree, ListTodo, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { getFirebaseIdToken } from '../lib/firebase/client.ts';

interface CodingWorkspaceFile {
  path: string;
  chars: number;
  updatedAtMs: number;
}

interface CodingWorkspaceViewProps {
  uid: string;
  chatId?: string | null;
  refreshKey: number;
}

interface WorkspaceSnapshot {
  files: CodingWorkspaceFile[];
  selectedPath?: string;
  selectedContent?: string;
  todos: Array<{ content: string; status: string }>;
  plan: { active: boolean; summary: string; approved: boolean };
}

export function CodingWorkspaceView({ uid, chatId, refreshKey }: CodingWorkspaceViewProps) {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [fileContent, setFileContent] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const authHeaders = async (): Promise<Record<string, string>> => {
    const headers: Record<string, string> = {};
    const idToken = await getFirebaseIdToken();
    if (idToken) headers['X-Firebase-Id-Token'] = idToken;
    return headers;
  };

  const loadWorkspace = async (pathToOpen?: string) => {
    setLoading(true);
    setError(null);
    try {
      const headers = await authHeaders();
      const params = new URLSearchParams({ uid });
      if (chatId) params.set('chatId', chatId);
      const res = await fetch(`/api/coding/workspace?${params.toString()}`, {
        credentials: 'same-origin',
        headers
      });
      const data = (await res.json().catch(() => ({}))) as WorkspaceSnapshot & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Unable to load the coding workspace.');
      }
      setSnapshot(data);
      const nextPath = pathToOpen || selectedPath || data.files[0]?.path || '';
      setSelectedPath(nextPath);
      if (nextPath) {
        const fileParams = new URLSearchParams({ uid, path: nextPath });
        const fileRes = await fetch(`/api/coding/file?${fileParams.toString()}`, {
          credentials: 'same-origin',
          headers
        });
        const fileData = (await fileRes.json().catch(() => ({}))) as { content?: string; error?: string };
        if (!fileRes.ok) {
          throw new Error(fileData.error || 'Unable to read the selected file.');
        }
        setFileContent(fileData.content || '');
      } else {
        setFileContent('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load the coding workspace.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadWorkspace();
    // The workspace reloads when the signed-in user, chat, or agent turn changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, chatId, refreshKey]);

  return (
    <div className="mx-auto flex h-full w-full max-w-6xl flex-col gap-4 px-4 py-5 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b theme-border pb-4">
        <div className="space-y-1">
          <h1 className="font-display text-xl font-semibold tracking-[-0.02em] theme-text-primary">
            Coding workspace
          </h1>
          <p className="max-w-2xl text-sm theme-text-secondary">
            The agent searches, edits, and verifies files here with MiniMax-style coding tools:
            glob, grep, read, edit, write, bash, and batched run_code.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadWorkspace(selectedPath)}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-3 text-xs font-medium theme-text-primary"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} strokeWidth={1.75} />
          Refresh
        </button>
      </header>

      {error && (
        <p className="rounded-lg border theme-border px-3 py-2 text-sm" style={{ color: 'var(--status-destructive)' }}>
          {error}
        </p>
      )}

      <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[240px_minmax(0,1fr)_240px]">
        <aside className="rounded-xl border theme-border theme-surface p-3">
          <div className="mb-2 flex items-center gap-2 text-xs font-medium theme-text-muted">
            <FolderTree className="h-3.5 w-3.5" strokeWidth={1.75} />
            Files
          </div>
          <ul className="space-y-1">
            {(snapshot?.files || []).map((file) => (
              <li key={file.path}>
                <button
                  type="button"
                  onClick={() => void loadWorkspace(file.path)}
                  className={`flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs ${
                    selectedPath === file.path
                      ? 'theme-elevated theme-text-primary'
                      : 'theme-text-secondary theme-hover'
                  }`}
                >
                  <span className="truncate font-mono">{file.path}</span>
                  <span className="ml-2 shrink-0 theme-text-muted">{file.chars}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="min-h-[320px] rounded-xl border theme-border theme-surface p-3">
          <div className="mb-2 flex items-center gap-2 text-xs font-medium theme-text-muted">
            <FileCode2 className="h-3.5 w-3.5" strokeWidth={1.75} />
            {selectedPath || 'No file selected'}
          </div>
          <pre className="max-h-[60vh] overflow-auto whitespace-pre-wrap font-mono text-[12px] leading-5 theme-text-primary">
            {fileContent || 'Ask the agent to inspect or change this workspace.'}
          </pre>
        </section>

        <aside className="space-y-4">
          <div className="rounded-xl border theme-border theme-surface p-3">
            <div className="mb-2 flex items-center gap-2 text-xs font-medium theme-text-muted">
              <ListTodo className="h-3.5 w-3.5" strokeWidth={1.75} />
              Todos
            </div>
            {(snapshot?.todos || []).length === 0 ? (
              <p className="text-xs theme-text-muted">No todos yet.</p>
            ) : (
              <ul className="space-y-1.5">
                {snapshot?.todos.map((todo) => (
                  <li key={`${todo.status}:${todo.content}`} className="text-xs theme-text-secondary">
                    <span className="font-mono theme-text-muted">[{todo.status}]</span> {todo.content}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="rounded-xl border theme-border theme-surface p-3">
            <p className="mb-2 text-xs font-medium theme-text-muted">Plan</p>
            {snapshot?.plan.summary ? (
              <p className="whitespace-pre-wrap text-xs theme-text-secondary">{snapshot.plan.summary}</p>
            ) : (
              <p className="text-xs theme-text-muted">
                {snapshot?.plan.active ? 'Plan mode is active.' : 'No plan recorded for this chat.'}
              </p>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
