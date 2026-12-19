import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decryptToken, encryptToken, type EncryptedPayload } from './crypto.ts';
import type { TokenConnectorId } from '../tools/index.ts';

const TOKEN_CONNECTORS: TokenConnectorId[] = ['github', 'notion', 'slack', 'outlook'];
const STORE_PATH =
  process.env.CONNECTOR_TOKEN_STORE_PATH || path.join(os.tmpdir(), 'pryzmium-connector-tokens.json');

type StoredTokenMap = Record<string, Partial<Record<TokenConnectorId, EncryptedPayload>>>;

function loadStore(): StoredTokenMap {
  try {
    if (!fs.existsSync(STORE_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')) as StoredTokenMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function persistStore(store: StoredTokenMap): void {
  const dir = path.dirname(STORE_PATH);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${STORE_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(store), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, STORE_PATH);
  fs.chmodSync(STORE_PATH, 0o600);
}

export function isTokenConnectorId(value: string): value is TokenConnectorId {
  return TOKEN_CONNECTORS.includes(value as TokenConnectorId);
}

export function saveConnectorToken(uid: string, provider: TokenConnectorId, token: string): void {
  const store = loadStore();
  store[uid] = { ...(store[uid] || {}), [provider]: encryptToken(token) };
  persistStore(store);
}

export function deleteConnectorToken(uid: string, provider: TokenConnectorId): void {
  const store = loadStore();
  if (!store[uid]) return;
  delete store[uid][provider];
  persistStore(store);
}

export function listConnectorTokenStatus(uid: string): Record<TokenConnectorId, boolean> {
  const store = loadStore();
  const row = store[uid] || {};
  return {
    github: Boolean(row.github) || Boolean(process.env.GITHUB_PAT?.trim()),
    notion: Boolean(row.notion) || Boolean(process.env.NOTION_TOKEN?.trim()),
    slack: Boolean(row.slack) || Boolean(process.env.SLACK_BOT_TOKEN?.trim()),
    outlook: Boolean(row.outlook) || Boolean(process.env.OUTLOOK_TOKEN?.trim())
  };
}

export function loadConnectorTokens(uid: string): Partial<Record<TokenConnectorId, string>> {
  const store = loadStore();
  const row = store[uid] || {};
  const tokens: Partial<Record<TokenConnectorId, string>> = {};
  for (const provider of TOKEN_CONNECTORS) {
    const encrypted = row[provider];
    if (encrypted) {
      try {
        tokens[provider] = decryptToken(encrypted);
        continue;
      } catch {
        // Fall through to optional server-level tokens.
      }
    }
  }
  if (!tokens.github && process.env.GITHUB_PAT?.trim()) tokens.github = process.env.GITHUB_PAT.trim();
  if (!tokens.notion && process.env.NOTION_TOKEN?.trim()) tokens.notion = process.env.NOTION_TOKEN.trim();
  if (!tokens.slack && process.env.SLACK_BOT_TOKEN?.trim()) tokens.slack = process.env.SLACK_BOT_TOKEN.trim();
  if (!tokens.outlook && process.env.OUTLOOK_TOKEN?.trim()) tokens.outlook = process.env.OUTLOOK_TOKEN.trim();
  return tokens;
}
