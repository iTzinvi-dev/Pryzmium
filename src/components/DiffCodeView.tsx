import { Check, Copy, Download, ExternalLink, FileDiff, GitBranch, GitPullRequest } from 'lucide-react';
import { useMemo, useState } from 'react';

interface ParsedDiffFile {
  path: string;
  additions: number;
  deletions: number;
  lines: string[];
}

interface DiffCodeViewProps {
  code: string;
  language?: string;
  contextText?: string;
  isCopied: boolean;
  onCopy: () => void;
  onDownload: (filename: string, content: string) => void;
}

export function isUnifiedDiffBlock(code: string, language?: string): boolean {
  const lang = (language || '').trim().toLowerCase();
  if (lang === 'diff' || lang === 'patch' || lang === 'git-diff') {
    return true;
  }
  const hasGitHeader = /^diff --git /m.test(code);
  const hasUnifiedHeaders = /^---\s+\S+/m.test(code) && /^\+\+\+\s+\S+/m.test(code);
  const hasHunk = /^@@\s+-\d+(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@/m.test(code);
  return hasGitHeader || (hasUnifiedHeaders && hasHunk);
}

function parseUnifiedDiff(code: string, contextText?: string): {
  files: ParsedDiffFile[];
  totalAdditions: number;
  totalDeletions: number;
  branchName: string | null;
  prUrl: string | null;
} {
  const rawLines = code.split('\n');
  const files: ParsedDiffFile[] = [];
  let current: ParsedDiffFile | null = null;

  const ensureCurrent = (fallbackPath = 'changes.patch') => {
    if (!current) {
      current = { path: fallbackPath, additions: 0, deletions: 0, lines: [] };
      files.push(current);
    }
    return current;
  };

  for (const line of rawLines) {
    const gitDiffMatch = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (gitDiffMatch) {
      current = {
        path: gitDiffMatch[2].trim(),
        additions: 0,
        deletions: 0,
        lines: [line]
      };
      files.push(current);
      continue;
    }

    const plusFileMatch = line.match(/^\+\+\+\s+(?:b\/)?(.+)$/);
    if (plusFileMatch) {
      const cleanedPath = plusFileMatch[1].trim().replace(/\t.*$/, '');
      if (cleanedPath && cleanedPath !== '/dev/null') {
        if (!current) {
          current = { path: cleanedPath, additions: 0, deletions: 0, lines: [line] };
          files.push(current);
          continue;
        }
        if (current.path === 'changes.patch') {
          current.path = cleanedPath;
        }
      }
      ensureCurrent().lines.push(line);
      continue;
    }

    const target = ensureCurrent();
    target.lines.push(line);
    if (line.startsWith('+') && !line.startsWith('+++')) {
      target.additions += 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      target.deletions += 1;
    }
  }

  const combinedText = `${contextText || ''}\n${code}`;
  const prMatch = combinedText.match(/https:\/\/(?:github\.com|gitlab\.com)\/[^\s)>\]"']+\/(?:pull|merge_requests)\/\d+/i);
  const branchMatch = combinedText.match(
    /(?:branch(?:\s+name)?\s*[:=]\s*`?([a-zA-Z0-9._/-]+)`?|\b(?:feat|fix|chore|refactor|docs)\/[a-zA-Z0-9._-]+\b)/i
  );

  const totalAdditions = files.reduce((sum, f) => sum + f.additions, 0);
  const totalDeletions = files.reduce((sum, f) => sum + f.deletions, 0);

  return {
    files,
    totalAdditions,
    totalDeletions,
    branchName: branchMatch ? (branchMatch[1] || branchMatch[0]).replace(/`/g, '') : null,
    prUrl: prMatch ? prMatch[0] : null
  };
}

export function DiffCodeView({
  code,
  contextText,
  isCopied,
  onCopy,
  onDownload
}: DiffCodeViewProps) {
  const parsed = useMemo(() => parseUnifiedDiff(code, contextText), [code, contextText]);
  const [selectedFileIndex, setSelectedFileIndex] = useState<number | 'all'>('all');

  const visibleFiles =
    selectedFileIndex === 'all'
      ? parsed.files
      : parsed.files[selectedFileIndex]
        ? [parsed.files[selectedFileIndex]]
        : parsed.files;

  return (
    <figure className="overflow-hidden rounded-xl border theme-border theme-surface">
      <figcaption className="flex flex-wrap items-center justify-between gap-2 border-b theme-border theme-subtle px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <FileDiff className="h-3.5 w-3.5 shrink-0 theme-accent-text" strokeWidth={1.75} />
          <span className="font-medium theme-text-primary">Diff</span>
          <span className="font-mono text-[11px] theme-text-muted tabular-nums">
            {parsed.files.length} {parsed.files.length === 1 ? 'file' : 'files'}
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
            <span className="status-pill-success rounded-md px-1.5 py-0.5 font-medium">
              +{parsed.totalAdditions}
            </span>
            <span className="status-pill-failed rounded-md px-1.5 py-0.5 font-medium">
              -{parsed.totalDeletions}
            </span>
          </span>
          {parsed.branchName && (
            <span className="inline-flex items-center gap-1 rounded-md status-pill-neutral px-2 py-0.5 font-mono text-[11px] max-w-[200px] truncate">
              <GitBranch className="h-3 w-3 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{parsed.branchName}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {parsed.prUrl && (
            <a
              href={parsed.prUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-2.5 text-[11px] font-medium theme-accent-text whitespace-nowrap shrink-0"
            >
              <GitPullRequest className="h-3 w-3 shrink-0" strokeWidth={1.75} />
              <span>View PR</span>
              <ExternalLink className="h-3 w-3 shrink-0" strokeWidth={1.75} />
            </a>
          )}

          <button
            type="button"
            onClick={onCopy}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-2.5 text-[11px] font-medium theme-text-primary whitespace-nowrap shrink-0"
            title="Copy diff"
          >
            {isCopied ? (
              <>
                <Check className="h-3 w-3 shrink-0 status-text-active" strokeWidth={1.75} />
                <span className="status-text-active">Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3 shrink-0 theme-text-secondary" strokeWidth={1.75} />
                <span>Copy</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => onDownload('changes.patch', code)}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border theme-border theme-elevated theme-hover px-2.5 text-[11px] font-medium theme-text-primary whitespace-nowrap shrink-0"
            title="Download changes.patch"
          >
            <Download className="h-3 w-3 shrink-0 theme-text-secondary" strokeWidth={1.75} />
            <span>Patch</span>
          </button>
        </div>
      </figcaption>

      {parsed.files.length > 1 && (
        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar border-b theme-border px-3.5 py-2 theme-canvas">
          <button
            type="button"
            onClick={() => setSelectedFileIndex('all')}
            className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
              selectedFileIndex === 'all'
                ? 'theme-btn-primary'
                : 'theme-text-secondary theme-hover'
            }`}
          >
            All files ({parsed.files.length})
          </button>
          {parsed.files.map((file, idx) => (
            <button
              key={`${file.path}_${idx}`}
              type="button"
              onClick={() => setSelectedFileIndex(idx)}
              className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[11px] transition-colors whitespace-nowrap shrink-0 ${
                selectedFileIndex === idx
                  ? 'theme-elevated border theme-border-strong theme-text-primary'
                  : 'theme-text-muted theme-hover'
              }`}
            >
              <span className="truncate max-w-[180px]">{file.path}</span>
              <span className="status-text-active tabular-nums">+{file.additions}</span>
              <span className="status-text-downtime tabular-nums">-{file.deletions}</span>
            </button>
          ))}
        </div>
      )}

      <div className="divide-y theme-border">
        {visibleFiles.map((file, fileIdx) => (
          <div key={`${file.path}_${fileIdx}`}>
            <div className="flex items-center justify-between gap-2 px-3.5 py-1.5 theme-canvas border-b theme-border text-[11px] font-mono">
              <span className="theme-text-primary truncate">{file.path}</span>
              <span className="shrink-0 tabular-nums space-x-1.5">
                <span className="status-text-active">+{file.additions}</span>
                <span className="status-text-downtime">-{file.deletions}</span>
              </span>
            </div>
            <pre className="overflow-x-auto py-2 font-mono text-xs leading-relaxed">
              {file.lines.map((line, lineIdx) => {
                const isAdd = line.startsWith('+') && !line.startsWith('+++');
                const isDel = line.startsWith('-') && !line.startsWith('---');
                const isHunk = line.startsWith('@@');
                const isMeta =
                  line.startsWith('diff --git') ||
                  line.startsWith('index ') ||
                  line.startsWith('--- ') ||
                  line.startsWith('+++ ');

                return (
                  <div
                    key={lineIdx}
                    className={`px-3.5 whitespace-pre ${
                      isAdd
                        ? 'status-pill-success'
                        : isDel
                          ? 'status-pill-failed'
                          : isHunk
                            ? 'theme-subtle theme-accent-text'
                            : isMeta
                              ? 'theme-text-muted'
                              : 'theme-text-primary'
                    }`}
                  >
                    {line || ' '}
                  </div>
                );
              })}
            </pre>
          </div>
        ))}
      </div>
    </figure>
  );
}
