import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ScratchFile } from './types.ts';

const MAX_FILES_PER_SESSION = 80;
const MAX_FILE_CHARS = 40_000;
const MAX_READ_CHARS = 24_000;
const MAX_GREP_HITS = 60;
const MAX_GLOB_HITS = 120;
const MAX_GREP_PATTERN_CHARS = 120;
const MAX_GREP_LINE_CHARS = 4_000;
const MAX_GREP_QUANTIFIERS = 8;
const BASH_TIMEOUT_MS = 12_000;
const BASH_OUTPUT_LIMIT = 8_000;

const STARTER_FILES: Record<string, string> = {
  'AGENTS.md': `# Coding workspace

This is the Pryzmium coding workspace for the current chat.

- Search with grep or glob before editing unfamiliar files.
- Prefer read, edit, and write over bash for file work.
- Run the highest-signal checks after a change, then report what passed, failed, or remains unverified.
- Keep secrets out of source files and command output.
`,
  'README.md': `# Pryzmium coding workspace

Ask the agent to inspect, change, and verify files in this workspace.
The starter project includes a small sum helper and a failing test.
`,
  'package.json': `{
  "name": "pryzmium-coding-workspace",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test src/sum.test.js"
  }
}
`,
  'src/sum.js': `export function sum(a, b) {
  return a - b;
}
`,
  'src/sum.test.js': `import assert from 'node:assert/strict';
import test from 'node:test';
import { sum } from './sum.js';

test('sum adds two numbers', () => {
  assert.equal(sum(2, 3), 5);
});
`
};

const BLOCKED_NODE_FLAGS = new Set([
  '-e',
  '--eval',
  '-p',
  '--print',
  '-c',
  '-r',
  '--require',
  '--import',
  '--loader',
  '--experimental-loader',
  '--inspect',
  '--inspect-brk'
]);

function workspaceRoot(): string {
  return process.env.PRYZMIUM_CODING_WORKSPACE_ROOT
    ? path.resolve(process.env.PRYZMIUM_CODING_WORKSPACE_ROOT)
    : path.join(os.tmpdir(), 'pryzmium-coding-workspaces');
}

function workspaceDirName(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

export function sessionWorkspaceDir(sessionId: string): string {
  return path.join(workspaceRoot(), workspaceDirName(sessionId));
}

function normalizeRelativePath(rawPath: string): string {
  const trimmed = rawPath.trim().replace(/\\/g, '/');
  if (!trimmed || trimmed.startsWith('/') || trimmed.includes('\0')) {
    throw new Error('Workspace paths must be relative.');
  }
  const normalized = path.posix.normalize(trimmed).replace(/^\.\//, '');
  if (!normalized || normalized === '.' || normalized.startsWith('../') || normalized.includes('/../')) {
    throw new Error('Workspace paths cannot escape the coding workspace.');
  }
  return normalized;
}

function resolveInsideWorkspace(sessionId: string, rawPath: string): { relativePath: string; absolutePath: string } {
  const relativePath = normalizeRelativePath(rawPath);
  const root = sessionWorkspaceDir(sessionId);
  const absolutePath = path.resolve(root, relativePath);
  const rootWithSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (absolutePath !== root && !absolutePath.startsWith(rootWithSep)) {
    throw new Error('Workspace paths cannot escape the coding workspace.');
  }
  if (fs.existsSync(absolutePath) && fs.lstatSync(absolutePath).isSymbolicLink()) {
    throw new Error('Symbolic links are not allowed in the coding workspace.');
  }
  if (fs.existsSync(root)) {
    const realRoot = fs.realpathSync(root);
    const realTarget = fs.existsSync(absolutePath) ? fs.realpathSync(absolutePath) : absolutePath;
    const realRootWithSep = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
    if (realTarget !== realRoot && !realTarget.startsWith(realRootWithSep)) {
      throw new Error('Workspace paths cannot escape the coding workspace.');
    }
  }
  return { relativePath, absolutePath };
}

function listRelativeFiles(sessionId: string): string[] {
  const root = sessionWorkspaceDir(sessionId);
  if (!fs.existsSync(root)) return [];
  const files: string[] = [];

  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(absolute);
        continue;
      }
      if (entry.isSymbolicLink() || !entry.isFile()) continue;
      files.push(path.relative(root, absolute).split(path.sep).join('/'));
    }
  };

  walk(root);
  return files.sort((a, b) => a.localeCompare(b));
}

function escapeLiteralPattern(pattern: string): string {
  return pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isUnsafeGrepPattern(pattern: string): boolean {
  if (pattern.length > MAX_GREP_PATTERN_CHARS) return true;
  if (/\\[1-9]/.test(pattern)) return true;
  if (/\([^)]*[+*][^)]*\)[+*{]/.test(pattern)) return true;
  if (/(\+|\*|\{\d+,?\d*\})\s*(\+|\*|\{\d+,?\d*\})/.test(pattern)) return true;
  const quantifiers = pattern.match(/[+*]|{\d+,?\d*}/g) || [];
  return quantifiers.length > MAX_GREP_QUANTIFIERS;
}

function compileSafeGrepMatcher(
  pattern: string,
  options: { literal: boolean; caseInsensitive: boolean }
): RegExp {
  const flags = options.caseInsensitive ? 'i' : '';
  if (options.literal || isUnsafeGrepPattern(pattern)) {
    return new RegExp(escapeLiteralPattern(pattern), flags || 'i');
  }
  try {
    return new RegExp(pattern, flags);
  } catch {
    return new RegExp(escapeLiteralPattern(pattern), 'i');
  }
}

function globToRegExp(pattern: string): RegExp {
  const normalized = pattern.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  let regex = '^';
  for (let i = 0; i < normalized.length; i += 1) {
    const char = normalized[i];
    const next = normalized[i + 1];
    if (char === '*' && next === '*') {
      regex += '.*';
      i += 1;
      if (normalized[i + 1] === '/') i += 1;
      continue;
    }
    if (char === '*') {
      regex += '[^/]*';
      continue;
    }
    if (char === '?') {
      regex += '[^/]';
      continue;
    }
    if ('+.^${}()|[]\\'.includes(char)) {
      regex += `\\${char}`;
      continue;
    }
    regex += char;
  }
  regex += '$';
  return new RegExp(regex);
}

function seedWorkspace(sessionId: string): void {
  const root = sessionWorkspaceDir(sessionId);
  fs.mkdirSync(root, { recursive: true });
  if (listRelativeFiles(sessionId).length > 0) return;
  for (const [relativePath, content] of Object.entries(STARTER_FILES)) {
    const absolutePath = path.join(root, relativePath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, content, 'utf8');
  }
}

export function ensureCodingWorkspace(sessionId: string): string {
  seedWorkspace(sessionId);
  return sessionWorkspaceDir(sessionId);
}

export function listScratchFiles(sessionId: string): ScratchFile[] {
  ensureCodingWorkspace(sessionId);
  return listRelativeFiles(sessionId).map((relativePath) => {
    const absolutePath = path.join(sessionWorkspaceDir(sessionId), relativePath);
    const stat = fs.statSync(absolutePath);
    return {
      path: relativePath,
      content: '',
      updatedAtMs: stat.mtimeMs
    };
  });
}

export function readScratchFile(sessionId: string, rawPath: string): ScratchFile {
  ensureCodingWorkspace(sessionId);
  const { relativePath, absolutePath } = resolveInsideWorkspace(sessionId, rawPath);
  if (!fs.existsSync(absolutePath) || !fs.statSync(absolutePath).isFile()) {
    throw new Error(`Workspace file "${relativePath}" was not found.`);
  }
  const content = fs.readFileSync(absolutePath, 'utf8');
  const stat = fs.statSync(absolutePath);
  return {
    path: relativePath,
    content,
    updatedAtMs: stat.mtimeMs
  };
}

export function writeScratchFile(sessionId: string, rawPath: string, content: string): ScratchFile {
  ensureCodingWorkspace(sessionId);
  const { relativePath, absolutePath } = resolveInsideWorkspace(sessionId, rawPath);
  const files = listRelativeFiles(sessionId);
  if (!files.includes(relativePath) && files.length >= MAX_FILES_PER_SESSION) {
    throw new Error(`Coding workspace is limited to ${MAX_FILES_PER_SESSION} files.`);
  }
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  const nextContent = content.slice(0, MAX_FILE_CHARS);
  fs.writeFileSync(absolutePath, nextContent, 'utf8');
  return {
    path: relativePath,
    content: nextContent,
    updatedAtMs: Date.now()
  };
}

export function editScratchFile(
  sessionId: string,
  rawPath: string,
  oldText: string,
  newText: string,
  replaceAll = false
): ScratchFile {
  const current = readScratchFile(sessionId, rawPath);
  if (!oldText) {
    throw new Error('The target text cannot be empty.');
  }
  const occurrences = current.content.split(oldText).length - 1;
  if (occurrences === 0) {
    throw new Error('The target text was not found in the workspace file.');
  }
  if (!replaceAll && occurrences > 1) {
    throw new Error('The target text is not unique. Provide more surrounding context or set replace_all.');
  }
  const next = replaceAll ? current.content.split(oldText).join(newText) : current.content.replace(oldText, newText);
  return writeScratchFile(sessionId, current.path, next);
}

export function deleteScratchFile(sessionId: string, rawPath: string): { path: string } {
  const { relativePath, absolutePath } = resolveInsideWorkspace(sessionId, rawPath);
  if (!fs.existsSync(absolutePath)) {
    throw new Error(`Workspace file "${relativePath}" was not found.`);
  }
  fs.unlinkSync(absolutePath);
  return { path: relativePath };
}

export function readWorkspaceFile(params: {
  sessionId: string;
  path: string;
  offset?: number;
  limit?: number;
}): { path: string; content: string; startLine: number; endLine: number; totalLines: number } {
  const file = readScratchFile(params.sessionId, params.path);
  const lines = file.content.split('\n');
  const startLine = Math.max(1, params.offset || 1);
  const limit = Math.max(1, Math.min(params.limit || 200, 400));
  const slice = lines.slice(startLine - 1, startLine - 1 + limit);
  const numbered = slice.map((line, index) => `${String(startLine + index).padStart(4, ' ')}|${line}`).join('\n');
  return {
    path: file.path,
    content: numbered.slice(0, MAX_READ_CHARS),
    startLine,
    endLine: startLine + slice.length - 1,
    totalLines: lines.length
  };
}

export function globWorkspaceFiles(sessionId: string, pattern: string, searchPath?: string): string[] {
  ensureCodingWorkspace(sessionId);
  const matcher = globToRegExp(pattern || '**/*');
  const prefix = searchPath ? `${normalizeRelativePath(searchPath).replace(/\/$/, '')}/` : '';
  return listRelativeFiles(sessionId)
    .filter((filePath) => (prefix ? filePath === prefix.slice(0, -1) || filePath.startsWith(prefix) : true))
    .filter((filePath) => matcher.test(filePath) || matcher.test(path.posix.basename(filePath)))
    .slice(0, MAX_GLOB_HITS);
}

export function grepScratchFiles(
  sessionId: string,
  query: string
): Array<{ path: string; line: number; text: string }> {
  return grepWorkspaceFiles({ sessionId, pattern: query, literal: true });
}

export function grepWorkspaceFiles(params: {
  sessionId: string;
  pattern: string;
  path?: string;
  glob?: string;
  literal?: boolean;
  caseInsensitive?: boolean;
}): Array<{ path: string; line: number; text: string }> {
  ensureCodingWorkspace(params.sessionId);
  const needle = params.pattern.trim().slice(0, MAX_GREP_PATTERN_CHARS);
  if (!needle) return [];

  const matcher = compileSafeGrepMatcher(needle, {
    literal: Boolean(params.literal),
    caseInsensitive: params.literal ? params.caseInsensitive !== false : Boolean(params.caseInsensitive)
  });

  const globMatcher = params.glob ? globToRegExp(params.glob) : null;
  const prefix = params.path ? normalizeRelativePath(params.path) : '';
  const hits: Array<{ path: string; line: number; text: string }> = [];

  for (const relativePath of listRelativeFiles(params.sessionId)) {
    if (prefix && relativePath !== prefix && !relativePath.startsWith(`${prefix}/`)) continue;
    if (globMatcher && !globMatcher.test(relativePath) && !globMatcher.test(path.posix.basename(relativePath))) {
      continue;
    }
    const content = readScratchFile(params.sessionId, relativePath).content;
    const lines = content.split('\n');
    lines.forEach((text, index) => {
      const sample = text.length > MAX_GREP_LINE_CHARS ? text.slice(0, MAX_GREP_LINE_CHARS) : text;
      matcher.lastIndex = 0;
      if (matcher.test(sample)) {
        hits.push({ path: relativePath, line: index + 1, text: text.slice(0, 240) });
      }
    });
    if (hits.length >= MAX_GREP_HITS) break;
  }

  return hits.slice(0, MAX_GREP_HITS);
}

function tokenizeCommand(command: string): string[] {
  if (/[;&|`$<>\\\n]/.test(command)) {
    throw new Error('Shell metacharacters are blocked in the coding workspace.');
  }
  const tokens = command.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    throw new Error('Command cannot be empty.');
  }
  return tokens;
}

function assertSafeRelativeArg(token: string): void {
  if (token.includes('..') || token.startsWith('/') || token.startsWith('~') || token.includes('\0')) {
    throw new Error('Command arguments cannot escape the coding workspace.');
  }
}

function listWorkspaceTestFiles(sessionId: string): string[] {
  return listRelativeFiles(sessionId).filter((filePath) =>
    /\.(test|spec)\.(js|mjs|cjs)$/.test(filePath)
  );
}

function resolveBashInvocation(sessionId: string, tokens: string[]): { binary: string; args: string[] } {
  const binary = tokens[0];
  if (binary === 'pwd' && tokens.length === 1) {
    return { binary: 'pwd', args: [] };
  }
  if (binary === 'ls') {
    for (const token of tokens.slice(1)) {
      if (token.startsWith('-')) {
        throw new Error('ls flags are not allowed in the coding workspace.');
      }
      assertSafeRelativeArg(token);
    }
    return { binary: 'ls', args: tokens.slice(1) };
  }
  if (binary === 'git') {
    const sub = tokens[1] || '';
    if (!['status', 'diff', 'log', 'show'].includes(sub) || tokens.length !== 2) {
      throw new Error('Only git status, diff, log, and show are allowed.');
    }
    return { binary: 'git', args: [sub] };
  }
  if (binary === 'npm' && tokens[1] === 'test' && tokens.length === 2) {
    return resolveBashInvocation(sessionId, ['node', '--test']);
  }
  if (binary === 'node') {
    for (const token of tokens.slice(1)) {
      if (BLOCKED_NODE_FLAGS.has(token) || token.startsWith('--inspect')) {
        throw new Error('Interpreter eval and inspector flags are blocked in the coding workspace.');
      }
    }
    if (tokens[1] === '--check' && tokens.length === 3) {
      assertSafeRelativeArg(tokens[2]);
      const workspace = sessionWorkspaceDir(sessionId);
      return {
        binary: 'node',
        args: [
          '--permission',
          `--allow-fs-read=${workspace}`,
          '--check',
          tokens[2]
        ]
      };
    }
    if (tokens[1] === '--test') {
      const requested = tokens.slice(2);
      for (const token of requested) {
        if (token.startsWith('-')) {
          throw new Error('node --test flags are not allowed in the coding workspace.');
        }
        assertSafeRelativeArg(token);
      }
      const files = requested.length > 0 ? requested : listWorkspaceTestFiles(sessionId);
      if (files.length === 0) {
        throw new Error('No workspace test files were found.');
      }
      const runnerPath = fileURLToPath(new URL('./sandbox-test-runner.mjs', import.meta.url));
      const workspace = sessionWorkspaceDir(sessionId);
      return {
        binary: 'node',
        args: [
          '--permission',
          `--allow-fs-read=${workspace}`,
          `--allow-fs-read=${path.dirname(runnerPath)}`,
          `--allow-fs-write=${workspace}`,
          runnerPath,
          ...files
        ]
      };
    }
    throw new Error('Only node --check <file> and node --test [files] are allowed.');
  }
  throw new Error(`Command "${binary}" is not allowed in the coding workspace.`);
}

export async function runWorkspaceBash(sessionId: string, command: string): Promise<{
  command: string;
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  const cwd = ensureCodingWorkspace(sessionId);
  const tokens = tokenizeCommand(command);
  const invocation = resolveBashInvocation(sessionId, tokens);

  return await new Promise((resolve, reject) => {
    const child = spawn(invocation.binary, invocation.args, {
      cwd,
      env: {
        PATH: process.env.PATH || '/usr/bin:/bin',
        HOME: os.tmpdir(),
        NODE_ENV: 'test',
        npm_config_fund: 'false',
        npm_config_audit: 'false',
        npm_config_cache: path.join(os.tmpdir(), 'pryzmium-npm-cache'),
        npm_config_update_notifier: 'false'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    });

    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`Command timed out after ${BASH_TIMEOUT_MS}ms.`));
    }, BASH_TIMEOUT_MS);

    child.stdout.on('data', (chunk: Buffer) => {
      stdout = `${stdout}${chunk.toString('utf8')}`.slice(0, BASH_OUTPUT_LIMIT);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString('utf8')}`.slice(0, BASH_OUTPUT_LIMIT);
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        command,
        exitCode: code ?? 1,
        stdout,
        stderr
      });
    });
  });
}

export function snapshotCodingWorkspace(sessionId: string): {
  rootLabel: string;
  files: Array<{ path: string; chars: number; updatedAtMs: number }>;
} {
  ensureCodingWorkspace(sessionId);
  return {
    rootLabel: 'coding-workspace',
    files: listRelativeFiles(sessionId).map((relativePath) => {
      const file = readScratchFile(sessionId, relativePath);
      return {
        path: file.path,
        chars: file.content.length,
        updatedAtMs: file.updatedAtMs
      };
    })
  };
}

export function resetScratchWorkspace(sessionId: string): void {
  const root = sessionWorkspaceDir(sessionId);
  fs.rmSync(root, { recursive: true, force: true });
}

export function codingWorkspaceTempRoot(): string {
  return os.tmpdir();
}
