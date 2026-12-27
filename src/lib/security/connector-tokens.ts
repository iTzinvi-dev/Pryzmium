import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decryptToken, encryptToken, type EncryptedPayload } from './crypto.ts';
import type { TokenConnectorId } from '../tools/index.ts';
import {
  deleteEncryptedConnectorToken,
  isDurableStoreConfigured,
  loadEncryptedConnectorTokens,
  saveEncryptedConnectorToken
} from '../../server/durable-store.ts';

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

async function readEncryptedRow(uid: string): Promise<Partial<Record<TokenConnectorId, EncryptedPayload>>> {
  if (isDurableStoreConfigured()) {
    return loadEncryptedConnectorTokens(uid);
  }
  return { ...(loadStore()[uid] || {}) };
}

export async function saveConnectorToken(uid: string, provider: TokenConnectorId, token: string): Promise<void> {
  const payload = encryptToken(token);
  if (isDurableStoreConfigured()) {
    await saveEncryptedConnectorToken(uid, provider, payload);
    return;
  }
  const store = loadStore();
  store[uid] = { ...(store[uid] || {}), [provider]: payload };
  persistStore(store);
}

export async function deleteConnectorToken(uid: string, provider: TokenConnectorId): Promise<void> {
  if (isDurableStoreConfigured()) {
    await deleteEncryptedConnectorToken(uid, provider);
    return;
  }
  const store = loadStore();
  if (!store[uid]) return;
  delete store[uid][provider];
  persistStore(store);
}

function isTruthyEnvFlag(raw: string | undefined): boolean {
  const value = (raw || '').trim().toLowerCase();
  return value === '1' || value === 'true' || value === 'yes' || value === 'on';
}

export function canUseOperatorConnectorTokens(uid: string): boolean {
  const cleanUid = uid.trim();
  if (!cleanUid) return false;

  const operatorUid = (process.env.OPERATOR_UID || '').trim();
  if (operatorUid && cleanUid === operatorUid) {
    return true;
  }

  const explicitLocalDev = isTruthyEnvFlag(process.env.PRYZMIUM_ALLOW_DEV_CONNECTOR_TOKENS);
  const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  return explicitLocalDev && !isProduction;
}

function operatorEnvToken(provider: TokenConnectorId): string | undefined {
  if (provider === 'github') return process.env.GITHUB_PAT?.trim() || undefined;
  if (provider === 'notion') return process.env.NOTION_TOKEN?.trim() || undefined;
  if (provider === 'slack') return process.env.SLACK_BOT_TOKEN?.trim() || undefined;
  return process.env.OUTLOOK_TOKEN?.trim() || undefined;
}

export async function listConnectorTokenStatus(uid: string): Promise<Record<TokenConnectorId, boolean>> {
  const row = await readEncryptedRow(uid);
  const allowOperatorFallback = canUseOperatorConnectorTokens(uid);
  return {
    github: Boolean(row.github) || (allowOperatorFallback && Boolean(operatorEnvToken('github'))),
    notion: Boolean(row.notion) || (allowOperatorFallback && Boolean(operatorEnvToken('notion'))),
    slack: Boolean(row.slack) || (allowOperatorFallback && Boolean(operatorEnvToken('slack'))),
    outlook: Boolean(row.outlook) || (allowOperatorFallback && Boolean(operatorEnvToken('outlook')))
  };
}

export async function loadConnectorTokens(uid: string): Promise<Partial<Record<TokenConnectorId, string>>> {
  const row = await readEncryptedRow(uid);
  const tokens: Partial<Record<TokenConnectorId, string>> = {};
  for (const provider of TOKEN_CONNECTORS) {
    const encrypted = row[provider];
    if (encrypted) {
      try {
        tokens[provider] = decryptToken(encrypted);
        continue;
      } catch {
        // Fall through to optional operator tokens when this uid is allowed to use them.
      }
    }
  }

  if (!canUseOperatorConnectorTokens(uid)) {
    return tokens;
  }

  if (!tokens.github && operatorEnvToken('github')) tokens.github = operatorEnvToken('github');
  if (!tokens.notion && operatorEnvToken('notion')) tokens.notion = operatorEnvToken('notion');
  if (!tokens.slack && operatorEnvToken('slack')) tokens.slack = operatorEnvToken('slack');
  if (!tokens.outlook && operatorEnvToken('outlook')) tokens.outlook = operatorEnvToken('outlook');
  return tokens;
}
