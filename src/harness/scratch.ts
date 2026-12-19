import type { ScratchFile } from './types.ts';

const MAX_FILES_PER_SESSION = 40;
const MAX_FILE_CHARS = 20_000;
const scratchBySession = new Map<string, Map<string, ScratchFile>>();

function normalizePath(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/\\/g, '/');
  if (!trimmed || trimmed.startsWith('/') || trimmed.includes('..')) {
    throw new Error('Scratch paths must be relative and cannot contain "..".');
  }
  return trimmed.replace(/^\.\//, '');
}

function filesFor(sessionId: string): Map<string, ScratchFile> {
  let files = scratchBySession.get(sessionId);
  if (!files) {
    files = new Map();
    scratchBySession.set(sessionId, files);
  }
  return files;
}

export function listScratchFiles(sessionId: string): ScratchFile[] {
  return [...filesFor(sessionId).values()].sort((a, b) => a.path.localeCompare(b.path));
}

export function readScratchFile(sessionId: string, rawPath: string): ScratchFile {
  const path = normalizePath(rawPath);
  const file = filesFor(sessionId).get(path);
  if (!file) {
    throw new Error(`Scratch file "${path}" was not found.`);
  }
  return file;
}

export function writeScratchFile(sessionId: string, rawPath: string, content: string): ScratchFile {
  const path = normalizePath(rawPath);
  const files = filesFor(sessionId);
  if (!files.has(path) && files.size >= MAX_FILES_PER_SESSION) {
    throw new Error(`Scratch workspace is limited to ${MAX_FILES_PER_SESSION} files.`);
  }
  const file: ScratchFile = {
    path,
    content: content.slice(0, MAX_FILE_CHARS),
    updatedAtMs: Date.now()
  };
  files.set(path, file);
  return file;
}

export function editScratchFile(
  sessionId: string,
  rawPath: string,
  oldText: string,
  newText: string
): ScratchFile {
  const current = readScratchFile(sessionId, rawPath);
  if (!current.content.includes(oldText)) {
    throw new Error('The target text was not found in the scratch file.');
  }
  return writeScratchFile(sessionId, current.path, current.content.replace(oldText, newText));
}

export function grepScratchFiles(
  sessionId: string,
  query: string
): Array<{ path: string; line: number; text: string }> {
  const needle = query.trim();
  if (!needle) return [];
  const hits: Array<{ path: string; line: number; text: string }> = [];
  for (const file of listScratchFiles(sessionId)) {
    const lines = file.content.split('\n');
    lines.forEach((text, index) => {
      if (text.toLowerCase().includes(needle.toLowerCase())) {
        hits.push({ path: file.path, line: index + 1, text: text.slice(0, 240) });
      }
    });
  }
  return hits.slice(0, 40);
}

export function resetScratchWorkspace(sessionId: string): void {
  scratchBySession.delete(sessionId);
}
