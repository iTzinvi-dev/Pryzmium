import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { BACKEND_FIREBASE_PROJECT_ID, BACKEND_FIRESTORE_DATABASE_ID } from '../lib/security/auth-verify.ts';
import type { EncryptedPayload } from '../lib/security/crypto.ts';
import type { TokenConnectorId } from '../lib/tools/index.ts';

export interface DurablePendingAction {
  actionId: string;
  uid: string;
  chatId: string;
  toolName: string;
  risk: 'write' | 'destructive';
  argsPreview: string;
  argsHash: string;
  serverSignature: string;
  warningText: string;
  status: 'pending' | 'executed' | 'rejected' | 'expired';
  expiresAtMs: number;
}

export interface DurableAuditEntry {
  logId: string;
  uid: string;
  chatId: string;
  toolName: string;
  risk: 'read' | 'write' | 'destructive';
  summary: string;
  status: 'success' | 'paused_for_confirm' | 'executed' | 'rejected' | 'error';
  durationMs: number;
}

export interface DurableAuthAccount {
  uid: string;
  email: string;
  displayName: string;
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
  emailVerified?: boolean;
  otpVerified?: boolean;
}

export interface DurableOtpRecord {
  email: string;
  uid: string;
  codeHash: string;
  expiresAtMs: number;
  attempts: number;
  createdAtMs: number;
  lastSentAtMs: number;
}

export interface DurableOtpRateRecord {
  timestamps: number[];
  lastSentAtMs: number;
}

export interface DurableShareSnapshot {
  shareId: string;
  ownerUid: string;
  chatId: string;
  title: string;
  modelId: string;
  modelLabel: string;
  authorName: string;
  createdAt: string;
  updatedAt: string;
  messages: Array<{
    messageId: string;
    role: 'user' | 'assistant';
    content: string;
    modelId: string;
    toolTraceSummary?: string;
  }>;
}

export interface DurableQuotaRecord {
  minuteTimestamps: number[];
  modelDailyCounts: Record<string, number>;
  providerDailyCounts: Record<string, number>;
  dailyRequestCount: number;
  dailyTokensUsed: number;
  lastResetDate: string;
}

const memoryPending = new Map<string, DurablePendingAction>();
const memoryNonces = new Map<string, number>();
const memoryAudit = new Map<string, DurableAuditEntry>();
const memoryTokens = new Map<string, Partial<Record<TokenConnectorId, EncryptedPayload>>>();
const memoryAccounts = new Map<string, DurableAuthAccount>();
const memoryConsentUids = new Set<string>();
const memoryConsentEmails = new Set<string>();
const memoryShares = new Map<string, DurableShareSnapshot>();
const memoryQuotas = new Map<string, DurableQuotaRecord>();
const memoryOtps = new Map<string, DurableOtpRecord>();
const memoryOtpRates = new Map<string, DurableOtpRateRecord>();

let cachedDb: Firestore | null | undefined;

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
}

function escapeJsonStringNewlines(text: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (const char of text) {
    if (inString && (char === '\n' || char === '\r')) {
      out += char === '\n' ? '\\n' : '\\r';
      escaped = false;
      continue;
    }
    out += char;
    if (!inString) {
      if (char === '"') inString = true;
      continue;
    }
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      escaped = true;
      continue;
    }
    if (char === '"') inString = false;
  }
  return out;
}

export function parseFirebaseServiceAccountJson(raw: string): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
} | null {
  const text = raw.trim();
  if (!text) return null;

  const candidates = [text];
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    candidates.push(text.slice(1, -1).trim());
  }
  if (text.includes('\n')) {
    candidates.push(escapeJsonStringNewlines(text));
  }

  for (const candidate of candidates) {
    try {
      let parsed: unknown = JSON.parse(candidate);
      if (typeof parsed === 'string') {
        parsed = JSON.parse(parsed);
      }
      if (!parsed || typeof parsed !== 'object') continue;
      const account = parsed as {
        project_id?: string;
        client_email?: string;
        private_key?: string;
      };
      if (account.project_id && account.client_email && account.private_key) {
        return {
          projectId: account.project_id,
          clientEmail: account.client_email,
          privateKey: account.private_key.replace(/\\n/g, '\n')
        };
      }
    } catch {
      // Try the next normalized form, then fall back to split env vars.
    }
  }
  return null;
}

function readServiceAccount(): {
  projectId: string;
  clientEmail: string;
  privateKey: string;
} | null {
  const jsonRaw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (jsonRaw) {
    const fromJson = parseFirebaseServiceAccountJson(jsonRaw);
    if (fromJson) return fromJson;
    console.error('[durable-store] FIREBASE_SERVICE_ACCOUNT_JSON did not parse into a service account.');
  }

  const projectId = (process.env.FIREBASE_PROJECT_ID || BACKEND_FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').trim().replace(/\\n/g, '\n');
  if (projectId && clientEmail && privateKey) {
    return { projectId, clientEmail, privateKey };
  }
  return null;
}

export function isDurableStoreConfigured(): boolean {
  return Boolean(readServiceAccount());
}

export function assertDurableStoreReady(): void {
  if (isProductionRuntime() && !isDurableStoreConfigured()) {
    throw new Error(
      'Durable Firestore storage is required in production. Set FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY, or FIREBASE_SERVICE_ACCOUNT_JSON.'
    );
  }
}

export function getAdminAuth(): Auth | null {
  const db = getDb();
  if (!db) return null;
  const app = getApps()[0];
  return app ? getAuth(app) : null;
}

export function getDurableDb(): Firestore | null {
  assertDurableStoreReady();
  return getDb();
}

function getDb(): Firestore | null {
  if (cachedDb !== undefined) return cachedDb;
  const account = readServiceAccount();
  if (!account) {
    cachedDb = null;
    return null;
  }

  const app: App =
    getApps()[0] ||
    initializeApp({
      credential: cert({
        projectId: account.projectId,
        clientEmail: account.clientEmail,
        privateKey: account.privateKey
      }),
      projectId: account.projectId
    });

  const databaseId = (process.env.FIRESTORE_DATABASE_ID || BACKEND_FIRESTORE_DATABASE_ID || '').trim();
  cachedDb = databaseId ? getFirestore(app, databaseId) : getFirestore(app);
  console.info(`[durable-store] Using Firestore database ${databaseId || '(default)'}.`);
  return cachedDb;
}

function pendingKey(uid: string, actionId: string): string {
  return `${uid}:${actionId}`;
}

export async function savePendingAction(action: DurablePendingAction): Promise<void> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) {
    memoryPending.set(pendingKey(action.uid, action.actionId), { ...action });
    return;
  }
  await db
    .collection('users')
    .doc(action.uid)
    .collection('pendingActions')
    .doc(action.actionId)
    .set({
      ...action,
      createdAt: new Date(),
      updatedAt: new Date()
    });
}

export async function getPendingAction(
  uid: string,
  actionId: string
): Promise<DurablePendingAction | null> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) {
    return memoryPending.get(pendingKey(uid, actionId)) || null;
  }
  const snap = await db.collection('users').doc(uid).collection('pendingActions').doc(actionId).get();
  if (!snap.exists) return null;
  return snap.data() as DurablePendingAction;
}

export async function consumePendingActionAndNonce(params: {
  uid: string;
  actionId: string;
  signature: string;
  nextStatus: 'executed' | 'rejected' | 'expired';
  expiresAtMs: number;
}): Promise<'ok' | 'missing' | 'replay' | 'mismatch'> {
  assertDurableStoreReady();
  const db = getDb();
  const now = Date.now();

  if (!db) {
    for (const [sig, exp] of memoryNonces) {
      if (exp <= now) memoryNonces.delete(sig);
    }
    const pending = memoryPending.get(pendingKey(params.uid, params.actionId));
    if (!pending) return 'missing';
    if (pending.serverSignature !== params.signature) return 'mismatch';
    if (pending.status !== 'pending' || memoryNonces.has(params.signature)) return 'replay';
    memoryNonces.set(params.signature, params.expiresAtMs);
    memoryPending.set(pendingKey(params.uid, params.actionId), {
      ...pending,
      status: params.nextStatus
    });
    return 'ok';
  }

  const pendingRef = db.collection('users').doc(params.uid).collection('pendingActions').doc(params.actionId);
  const nonceRef = db.collection('serverState').doc('hitlNonces').collection('items').doc(params.signature);

  return db.runTransaction(async (tx) => {
    const [pendingSnap, nonceSnap] = await Promise.all([tx.get(pendingRef), tx.get(nonceRef)]);
    if (!pendingSnap.exists) return 'missing';
    const pending = pendingSnap.data() as DurablePendingAction;
    if (pending.uid !== params.uid || pending.serverSignature !== params.signature) return 'mismatch';
    if (pending.status !== 'pending' || nonceSnap.exists) return 'replay';
    if (nonceSnap.exists) return 'replay';
    tx.set(nonceRef, { expiresAtMs: params.expiresAtMs, uid: params.uid, actionId: params.actionId });
    tx.update(pendingRef, { status: params.nextStatus, updatedAt: new Date() });
    return 'ok';
  });
}

export async function writeAuditLog(entry: DurableAuditEntry): Promise<void> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) {
    memoryAudit.set(`${entry.uid}:${entry.logId}`, { ...entry });
    return;
  }
  await db
    .collection('users')
    .doc(entry.uid)
    .collection('auditLog')
    .doc(entry.logId)
    .set({
      ...entry,
      createdAt: new Date()
    });
}

export async function saveEncryptedConnectorToken(
  uid: string,
  provider: TokenConnectorId,
  payload: EncryptedPayload
): Promise<void> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) {
    memoryTokens.set(uid, { ...(memoryTokens.get(uid) || {}), [provider]: payload });
    return;
  }
  await db.collection('users').doc(uid).collection('connections').doc(provider).set({
    provider,
    encryptedRefreshToken: payload.ciphertext,
    iv: payload.iv,
    authTag: payload.authTag,
    keyVersion: payload.keyVersion
  });
}

export async function deleteEncryptedConnectorToken(uid: string, provider: TokenConnectorId): Promise<void> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) {
    const row = memoryTokens.get(uid);
    if (row) delete row[provider];
    return;
  }
  await db.collection('users').doc(uid).collection('connections').doc(provider).delete();
}

export async function loadEncryptedConnectorTokens(
  uid: string
): Promise<Partial<Record<TokenConnectorId, EncryptedPayload>>> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) {
    return { ...(memoryTokens.get(uid) || {}) };
  }
  const snap = await db.collection('users').doc(uid).collection('connections').get();
  const tokens: Partial<Record<TokenConnectorId, EncryptedPayload>> = {};
  for (const doc of snap.docs) {
    const data = doc.data() as {
      encryptedRefreshToken?: string;
      iv?: string;
      authTag?: string;
      keyVersion?: number;
    };
    if (data.encryptedRefreshToken && data.iv && data.authTag) {
      tokens[doc.id as TokenConnectorId] = {
        ciphertext: data.encryptedRefreshToken,
        iv: data.iv,
        authTag: data.authTag,
        keyVersion: Number(data.keyVersion || 1)
      };
    }
  }
  return tokens;
}

export async function saveAuthAccount(account: DurableAuthAccount): Promise<void> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) {
    memoryAccounts.set(account.email.toLowerCase(), { ...account, email: account.email.toLowerCase() });
    return;
  }
  await db.collection('serverState').doc('authAccounts').collection('items').doc(account.email.toLowerCase()).set(account);
}

export async function loadAuthAccount(email: string): Promise<DurableAuthAccount | null> {
  assertDurableStoreReady();
  const db = getDb();
  const key = email.toLowerCase();
  if (!db) return memoryAccounts.get(key) || null;
  const snap = await db.collection('serverState').doc('authAccounts').collection('items').doc(key).get();
  return snap.exists ? (snap.data() as DurableAuthAccount) : null;
}

export async function loadAllAuthAccounts(): Promise<DurableAuthAccount[]> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) return [...memoryAccounts.values()];
  const snap = await db.collection('serverState').doc('authAccounts').collection('items').get();
  return snap.docs.map((doc) => doc.data() as DurableAuthAccount);
}

export async function recordConsent(uid: string, email?: string): Promise<void> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) {
    if (uid) memoryConsentUids.add(uid);
    if (email) memoryConsentEmails.add(email.toLowerCase());
    return;
  }
  const payload = {
    uid,
    email: email || '',
    accepted: true,
    updatedAt: new Date()
  };
  if (uid) {
    await db.collection('serverState').doc('consent').collection('items').doc(uid).set(payload);
  }
  if (email) {
    await db.collection('serverState').doc('consentEmails').collection('items').doc(email.toLowerCase()).set(payload);
  }
}

export async function hasConsent(uid: string, email?: string): Promise<boolean> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) {
    return memoryConsentUids.has(uid) || Boolean(email && memoryConsentEmails.has(email.toLowerCase()));
  }
  if (uid) {
    const snap = await db.collection('serverState').doc('consent').collection('items').doc(uid).get();
    if (snap.exists && snap.data()?.accepted) return true;
  }
  if (email) {
    const snap = await db
      .collection('serverState')
      .doc('consentEmails')
      .collection('items')
      .doc(email.toLowerCase())
      .get();
    return Boolean(snap.exists && snap.data()?.accepted);
  }
  return false;
}

export async function saveShare(snapshot: DurableShareSnapshot): Promise<void> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) {
    memoryShares.set(snapshot.shareId, snapshot);
    return;
  }
  await db.collection('serverState').doc('shares').collection('items').doc(snapshot.shareId).set(snapshot);
  await db
    .collection('serverState')
    .doc('shareByChat')
    .collection('items')
    .doc(`${snapshot.ownerUid}_${snapshot.chatId}`)
    .set({ shareId: snapshot.shareId });
}

export async function loadShare(shareId: string): Promise<DurableShareSnapshot | null> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) return memoryShares.get(shareId) || null;
  const snap = await db.collection('serverState').doc('shares').collection('items').doc(shareId).get();
  return snap.exists ? (snap.data() as DurableShareSnapshot) : null;
}

export async function findShareByOwnerChat(ownerUid: string, chatId: string): Promise<DurableShareSnapshot | null> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) {
    return [...memoryShares.values()].find((item) => item.ownerUid === ownerUid && item.chatId === chatId) || null;
  }
  const mapSnap = await db
    .collection('serverState')
    .doc('shareByChat')
    .collection('items')
    .doc(`${ownerUid}_${chatId}`)
    .get();
  const shareId = typeof mapSnap.data()?.shareId === 'string' ? mapSnap.data()?.shareId : '';
  if (!shareId) return null;
  return loadShare(shareId);
}

export async function loadQuota(uid: string): Promise<DurableQuotaRecord | null> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) return memoryQuotas.get(uid) || null;
  const snap = await db.collection('serverState').doc('quotas').collection('items').doc(uid).get();
  return snap.exists ? (snap.data() as DurableQuotaRecord) : null;
}

export async function saveQuota(uid: string, record: DurableQuotaRecord): Promise<void> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) {
    memoryQuotas.set(uid, record);
    return;
  }
  await db.collection('serverState').doc('quotas').collection('items').doc(uid).set(record);
}

function otpDocId(email: string): string {
  return email.trim().toLowerCase();
}

export async function saveOtpRecord(record: DurableOtpRecord): Promise<void> {
  assertDurableStoreReady();
  const db = getDb();
  const key = otpDocId(record.email);
  if (!db) {
    memoryOtps.set(key, { ...record, email: key });
    return;
  }
  await db.collection('serverState').doc('otpCodes').collection('items').doc(key).set({
    ...record,
    email: key
  });
}

export async function loadOtpRecord(email: string): Promise<DurableOtpRecord | null> {
  assertDurableStoreReady();
  const db = getDb();
  const key = otpDocId(email);
  if (!db) return memoryOtps.get(key) || null;
  const snap = await db.collection('serverState').doc('otpCodes').collection('items').doc(key).get();
  return snap.exists ? (snap.data() as DurableOtpRecord) : null;
}

export async function deleteOtpRecord(email: string): Promise<void> {
  assertDurableStoreReady();
  const db = getDb();
  const key = otpDocId(email);
  if (!db) {
    memoryOtps.delete(key);
    return;
  }
  await db.collection('serverState').doc('otpCodes').collection('items').doc(key).delete();
}

export async function consumeOtpVerification(params: {
  email: string;
  codeHash: string;
  nowMs: number;
  maxAttempts: number;
  hashesMatch: (expected: string, actual: string) => boolean;
}): Promise<'ok' | 'missing' | 'expired' | 'locked' | 'mismatch'> {
  assertDurableStoreReady();
  const db = getDb();
  const key = otpDocId(params.email);

  const evaluate = (record: DurableOtpRecord | null): {
    result: 'ok' | 'missing' | 'expired' | 'locked' | 'mismatch';
    next: DurableOtpRecord | null;
    remove: boolean;
  } => {
    if (!record) return { result: 'missing', next: null, remove: false };
    if (record.expiresAtMs <= params.nowMs) return { result: 'expired', next: null, remove: true };
    if (record.attempts >= params.maxAttempts) return { result: 'locked', next: null, remove: true };
    if (!params.hashesMatch(record.codeHash, params.codeHash)) {
      const attempts = record.attempts + 1;
      if (attempts >= params.maxAttempts) {
        return { result: 'locked', next: null, remove: true };
      }
      return { result: 'mismatch', next: { ...record, attempts }, remove: false };
    }
    return { result: 'ok', next: null, remove: true };
  };

  if (!db) {
    const outcome = evaluate(memoryOtps.get(key) || null);
    if (outcome.remove) memoryOtps.delete(key);
    else if (outcome.next) memoryOtps.set(key, outcome.next);
    return outcome.result;
  }

  const ref = db.collection('serverState').doc('otpCodes').collection('items').doc(key);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const outcome = evaluate(snap.exists ? (snap.data() as DurableOtpRecord) : null);
    if (outcome.remove) tx.delete(ref);
    else if (outcome.next) tx.set(ref, outcome.next);
    return outcome.result;
  });
}

export async function loadOtpRate(key: string): Promise<DurableOtpRateRecord | null> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) return memoryOtpRates.get(key) || null;
  const snap = await db.collection('serverState').doc('otpRates').collection('items').doc(key).get();
  return snap.exists ? (snap.data() as DurableOtpRateRecord) : null;
}

export async function saveOtpRate(key: string, record: DurableOtpRateRecord): Promise<void> {
  assertDurableStoreReady();
  const db = getDb();
  if (!db) {
    memoryOtpRates.set(key, record);
    return;
  }
  await db.collection('serverState').doc('otpRates').collection('items').doc(key).set(record);
}

export async function markAuthAccountVerified(email: string): Promise<DurableAuthAccount | null> {
  assertDurableStoreReady();
  const account = await loadAuthAccount(email);
  if (!account) return null;
  const next = { ...account, emailVerified: true, otpVerified: true };
  await saveAuthAccount(next);
  return next;
}

export function resetDurableStoreForTest(): void {
  memoryPending.clear();
  memoryNonces.clear();
  memoryAudit.clear();
  memoryTokens.clear();
  memoryAccounts.clear();
  memoryConsentUids.clear();
  memoryConsentEmails.clear();
  memoryShares.clear();
  memoryQuotas.clear();
  memoryOtps.clear();
  memoryOtpRates.clear();
  cachedDb = undefined;
}

export function durableStoreUsesFallback(): boolean {
  return !isDurableStoreConfigured();
}
