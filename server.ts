import 'dotenv/config';
import crypto from 'crypto';
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import express, { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { runBoundedAgentLoop } from './src/lib/agent/loop.ts';
import { runWithAbortSignal } from './src/lib/security/abort.ts';
import { readScratchFile, snapshotCodingWorkspace } from './src/harness/coding-workspace.ts';
import { getSessionPlan, getSessionTodos } from './src/harness/state.ts';
import { isBlockedPublicPath } from './src/lib/security/static-guard.ts';
import { dedupeGeneratedImages } from './src/lib/generated-image-store.ts';
import {
  deleteConnectorToken,
  isTokenConnectorId,
  listConnectorTokenStatus,
  loadConnectorTokens,
  saveConnectorToken
} from './src/lib/security/connector-tokens.ts';

dns.setDefaultResultOrder('ipv4first');
if (typeof net.setDefaultAutoSelectFamily === 'function') {
  net.setDefaultAutoSelectFamily(false);
}
import {
  getProviderHealthStatus,
  ModelProvider,
  ModelRegistryEntry
} from './src/lib/models/registry.ts';
import {
  createTemporaryActivityRun,
  finalizeTemporaryActivityRun,
  getTemporaryActivityRunForUser,
  listTemporaryActivityRunsForChat,
  upsertActivityRunStep
} from './src/server/orchestrator/activityStore.ts';
import {
  getCachedLiveModelCatalog,
  getLiveMergedModelCatalog,
  sanitizeModelDescription,
  sanitizeModelDisplayLabel
} from './src/server/orchestrator/liveModelCatalog.ts';
import {
  getConfiguredProvidersList,
  isProviderConfiguredOnServer
} from './src/server/orchestrator/modelRegistry.ts';
import { warmOrchestratorClassifier } from './src/server/orchestrator/nonLlmRouter.ts';
import {
  buildClearSessionCookieHeader,
  buildContentSecurityPolicyHeader,
  buildSessionCookieHeader,
  createServerSessionToken,
  extractTrustedClientIp,
  isConfiguredDeploymentHost,
  normalizeHostHeader,
  RequestSecurityContext,
  resolveConfiguredTrustProxyHops,
  verifyFirebaseIdTokenHeader,
  verifyRequestOriginAndContext
} from './src/lib/security/auth-verify.ts';
import {
  assertCryptoConfiguration,
  canonicalizeArgs,
  computeArgsHash,
  decryptToken,
  encryptToken,
  signPendingAction,
  verifyPendingActionSignature
} from './src/lib/security/crypto.ts';
import {
  AppError,
  createAuthError,
  createConflictError,
  createForbiddenError,
  createGoneError,
  createNotFoundError,
  createRateLimitError,
  createValidationError,
  normalizeToAppError,
  redactSensitiveData
} from './src/lib/security/errors.ts';
import {
  addActualTokenUsage,
  checkAndConsumeRateLimit,
  checkEndpointRateLimit,
  EndpointBucketType,
  getEndpointRateLimitSnapshot,
  flushUserQuota,
  getUserModelUsageSnapshot,
  hydrateUserQuota,
  PROVIDER_DAILY_LIMITS_24H,
  PRYZM_DAILY_LIMIT_24H,
  RATE_LIMIT_CONFIG,
  SIGN_IN_LIMIT_CONFIG
} from './src/lib/security/ratelimit.ts';
import {
  ALL_TOOLS,
  ConnectorId,
  evaluateConfirmConnectorEnablement,
  getToolByName,
  isHitlConfirmableRisk
} from './src/lib/tools/index.ts';
import {
  assertDurableStoreReady,
  consumePendingActionAndNonce,
  findShareByOwnerChat,
  getPendingAction,
  hasConsent,
  loadAuthAccount,
  loadShare,
  recordConsent,
  saveAuthAccount,
  savePendingAction,
  saveShare,
  writeAuditLog,
  consumeOtpVerification,
  getAdminAuth,
  loadOtpRate,
  loadOtpRecord,
  markAuthAccountVerified,
  saveOtpRate,
  saveOtpRecord
} from './src/server/durable-store.ts';
import {
  generateOtpCode,
  hashOtpCode,
  isValidEmailAddress,
  isValidOtpCode,
  OTP_EMAIL_MAX_REQUESTS,
  OTP_EMAIL_WINDOW_MS,
  OTP_IP_MAX_REQUESTS,
  OTP_IP_WINDOW_MS,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  otpHashesMatch
} from './src/lib/security/otp.ts';
import { isOtpMailConfigured, sendOtpEmail, shouldExposeTestOtp } from './src/server/otp-mail.ts';
import { isProductionRuntime } from './src/server/durable-store.ts';

interface ServerAuthAccount {
  uid: string;
  email: string;
  displayName: string;
  passwordSalt: string;
  passwordHash: string;
  createdAt: string;
  emailVerified?: boolean;
  otpVerified?: boolean;
}

const serverAuthAccountsByEmail = new Map<string, ServerAuthAccount>();
const AUTH_STORE_PATH =
  process.env.AUTH_STORE_PATH || path.join(os.tmpdir(), 'pryzmium-auth-accounts.json');
const DUMMY_PASSWORD_SALT = crypto.randomBytes(16).toString('hex');
let dummyPasswordHash = '';

function isAiKillSwitchEnabled(): boolean {
  const raw = (process.env.AI_GLOBAL_KILL_SWITCH || '').trim().toLowerCase();
  return raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on';
}

function loadServerAuthAccounts(): void {
  try {
    const raw = fs.readFileSync(AUTH_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as ServerAuthAccount[];
    if (!Array.isArray(parsed)) return;
    for (const account of parsed) {
      if (!account || typeof account !== 'object') continue;
      if (typeof account.email !== 'string' || typeof account.uid !== 'string') continue;
      if (typeof account.passwordSalt !== 'string' || typeof account.passwordHash !== 'string') continue;
      serverAuthAccountsByEmail.set(account.email.toLowerCase(), {
        ...account,
        email: account.email.toLowerCase()
      });
    }
  } catch {
    return;
  }
}

function persistServerAuthAccounts(): void {
  const dir = path.dirname(AUTH_STORE_PATH);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${AUTH_STORE_PATH}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify([...serverAuthAccountsByEmail.values()]), {
    encoding: 'utf8',
    mode: 0o600
  });
  fs.renameSync(tmpPath, AUTH_STORE_PATH);
  fs.chmodSync(AUTH_STORE_PATH, 0o600);
}

loadServerAuthAccounts();
const acceptedConsentUids = new Set<string>();
const acceptedConsentEmails = new Set<string>();
const usedConfirmationSignatures = new Map<string, number>();

interface SharedChatMessageItem {
  messageId: string;
  role: 'user' | 'assistant';
  content: string;
  modelId: string;
  toolTraceSummary?: string;
}

interface SharedChatSnapshot {
  shareId: string;
  ownerUid: string;
  chatId: string;
  title: string;
  modelId: string;
  modelLabel: string;
  authorName: string;
  createdAt: string;
  updatedAt: string;
  messages: SharedChatMessageItem[];
}

const sharedChatsStore = new Map<string, SharedChatSnapshot>();
const MAX_STORE_ENTRIES = 1000;

export function extractClientIp(req: Request): string {
  return extractTrustedClientIp({
    socketRemoteAddress: req.socket?.remoteAddress,
    forwardedForHeader: req.headers['x-forwarded-for']
  });
}

function resolveRequestHost(req: Request): string {
  const trustHops = resolveConfiguredTrustProxyHops();
  if (trustHops >= 1 && trustHops <= 5) {
    const forwardedHost = req.headers['x-forwarded-host'];
    const rawForwarded = Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost;
    if (typeof rawForwarded === 'string' && rawForwarded.trim()) {
      const normalized = normalizeHostHeader(rawForwarded);
      if (normalized && isConfiguredDeploymentHost(normalized)) {
        return normalized;
      }
    }
  }
  return normalizeHostHeader(typeof req.headers.host === 'string' ? req.headers.host : undefined);
}

function isRequestSecure(req: Request): boolean {
  if (req.secure || process.env.NODE_ENV === 'production') {
    return true;
  }
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}

function buildRequestSecurityContext(req: Request): RequestSecurityContext {
  return {
    method: req.method,
    originHeader:
      typeof req.headers.origin === 'string' ? req.headers.origin : undefined,
    refererHeader:
      typeof req.headers.referer === 'string' ? req.headers.referer : undefined,
    hostHeader: resolveRequestHost(req),
    secFetchSiteHeader:
      typeof req.headers['sec-fetch-site'] === 'string'
        ? req.headers['sec-fetch-site']
        : undefined,
    userAgentHeader:
      typeof req.headers['user-agent'] === 'string'
        ? req.headers['user-agent']
        : undefined
  };
}

function getIdTokenHeader(req: Request): string | undefined {
  const headerToken = req.headers['x-firebase-id-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  return undefined;
}

function sendCustomError(
  req: Request,
  res: Response,
  err: unknown,
  extraFields?: Record<string, unknown>
): void {
  const appErr = normalizeToAppError(err);
  if (typeof appErr.retryAfterSec === 'number' && appErr.retryAfterSec > 0) {
    res.setHeader('Retry-After', String(appErr.retryAfterSec));
  }
  const serialized = appErr.toJSON(req.originalUrl || req.path || '/api');
  res.status(appErr.statusCode).json({
    ...serialized,
    ...(extraFields || {})
  });
}

function enforceRateLimitBucket(
  req: Request,
  res: Response,
  bucket: EndpointBucketType,
  customIdentifier?: string
): boolean {
  const identifier = customIdentifier || extractClientIp(req);
  const check = checkEndpointRateLimit({
    bucket,
    identifier
  });

  res.setHeader('X-RateLimit-Limit', String(check.limit));
  res.setHeader('X-RateLimit-Remaining', String(check.remaining));
  res.setHeader('X-RateLimit-Reset', String(check.resetEpochSec));

  if (!check.allowed) {
    sendCustomError(
      req,
      res,
      createRateLimitError({
        message: check.reason || 'Too many requests to this endpoint.',
        retryAfterSec: check.retryAfterSec,
        isQuota: false
      })
    );
    return false;
  }
  return true;
}

function scryptKey(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    crypto.scrypt(
      password,
      salt,
      64,
      { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
      (err, derived) => {
        if (err || !derived) {
          reject(err || new Error('scrypt failed'));
          return;
        }
        resolve(derived);
      }
    );
  });
}

async function hashPasswordScrypt(
  password: string,
  saltHex?: string
): Promise<{ salt: string; hash: string }> {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = await scryptKey(password, salt);
  return { salt, hash: derived.toString('hex') };
}

async function verifyPasswordScrypt(
  password: string,
  salt: string,
  expectedHash: string
): Promise<boolean> {
  const { hash } = await hashPasswordScrypt(password, salt);
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(expectedHash, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

async function burnPasswordCheck(password: string): Promise<void> {
  if (!dummyPasswordHash) {
    const hashed = await hashPasswordScrypt('not-a-real-password', DUMMY_PASSWORD_SALT);
    dummyPasswordHash = hashed.hash;
  }
  await verifyPasswordScrypt(password, DUMMY_PASSWORD_SALT, dummyPasswordHash);
}

function publicShareSnapshot(snapshot: SharedChatSnapshot) {
  const { ownerUid: _ownerUid, ...publicSnapshot } = snapshot;
  return publicSnapshot;
}

async function persistIssuedPendingAction(params: {
  uid: string;
  chatId: string;
  pendingAction: {
    actionId: string;
    toolName: string;
    risk: 'write' | 'destructive';
    argsPreview: string;
    argsHash: string;
    serverSignature: string;
    warningText: string;
    expiresAtMs: number;
  };
}): Promise<void> {
  await savePendingAction({
    ...params.pendingAction,
    uid: params.uid,
    chatId: params.chatId,
    status: 'pending'
  });
}

async function persistAuditEntries(
  uid: string,
  chatId: string,
  entries: Array<{
    logId?: string;
    toolName: string;
    risk: 'read' | 'write' | 'destructive';
    summary: string;
    status: 'success' | 'paused_for_confirm' | 'executed' | 'rejected' | 'error';
    durationMs: number;
  }>
): Promise<void> {
  for (const entry of entries) {
    await writeAuditLog({
      logId: entry.logId || `log_${crypto.randomBytes(8).toString('hex')}`,
      uid,
      chatId,
      toolName: entry.toolName,
      risk: entry.risk,
      summary: entry.summary,
      status: entry.status,
      durationMs: entry.durationMs
    });
  }
}

function buildModelsListForUser(uid?: string, catalogOverride?: ModelRegistryEntry[]) {
  const snapshot = uid
    ? getUserModelUsageSnapshot(uid)
    : {
        requestsToday: 0,
        tokensToday: 0,
        modelCountsToday: {} as Record<string, number>,
        providerCountsToday: {
          openrouter: 0,
          groq: 0,
          xkiro: 0,
          gemini: 0
        } as Record<ModelProvider, number>
      };

  const configuredProviders = getConfiguredProvidersList();
  const hasAnyConfiguredProvider = configuredProviders.length > 0;
  const hasAnyHealthyProvider = hasAnyConfiguredProvider
    ? configuredProviders.some((p) => getProviderHealthStatus(p) === 'active')
    : (['groq', 'openrouter', 'xkiro', 'gemini'] as ModelProvider[]).some(
        (p) => getProviderHealthStatus(p) === 'active'
      );

  const catalog = catalogOverride || getCachedLiveModelCatalog();

  return catalog.map((m) => {
    const cleanLabel = sanitizeModelDisplayLabel(m.label);
    const cleanBestFor = sanitizeModelDescription(m.bestFor);
    const cleanDescription = sanitizeModelDescription(m.description);

    if (m.isAutoOrchestrator) {
      const totalCap24h = PRYZM_DAILY_LIMIT_24H;
      const remaining24h = Math.max(0, totalCap24h - snapshot.requestsToday);
      const effectiveStatus: 'active' | 'downtime' =
        !hasAnyHealthyProvider || remaining24h <= 0 ? 'downtime' : 'active';

      return {
        ...m,
        label: cleanLabel,
        bestFor: cleanBestFor,
        description: cleanDescription,
        dailyLimit24h: totalCap24h,
        remaining24h,
        providerLimit24h: totalCap24h,
        providerRemaining24h: remaining24h,
        configuredOnServer: hasAnyConfiguredProvider,
        providerStatus: effectiveStatus
      };
    }

    const providerCap24h = PROVIDER_DAILY_LIMITS_24H[m.provider] ?? m.dailyLimit24h;
    const effectiveModelLimit24h = providerCap24h;
    const usedByModel = snapshot.modelCountsToday[m.id] || 0;
    const usedByProvider = snapshot.providerCountsToday?.[m.provider] || 0;
    const effectiveUsed = Math.max(usedByModel, usedByProvider);
    const remaining24h = Math.max(0, effectiveModelLimit24h - effectiveUsed);
    const providerRemaining24h = Math.max(0, providerCap24h - usedByProvider);
    const providerHealth = getProviderHealthStatus(m.provider);
    const configured = isProviderConfiguredOnServer(m.provider);
    const effectiveStatus: 'active' | 'downtime' =
      providerHealth === 'downtime' || remaining24h <= 0 ? 'downtime' : 'active';

    return {
      ...m,
      label: cleanLabel,
      bestFor: cleanBestFor,
      description: cleanDescription,
      dailyLimit24h: effectiveModelLimit24h,
      remaining24h,
      providerLimit24h: providerCap24h,
      providerRemaining24h,
      configuredOnServer: configured,
      providerStatus: effectiveStatus
    };
  });
}

const ALL_CONNECTOR_IDS = [
  'system',
  'search',
  'maps',
  'notes',
  'gmail',
  'calendar',
  'drive',
  'docs',
  'tasks',
  'sheets',
  'keep',
  'contacts',
  'youtube',
  'github',
  'notion',
  'slack',
  'outlook',
  'code'
] as const;

const DEFAULT_ENABLED_CONNECTORS: Array<(typeof ALL_CONNECTOR_IDS)[number]> = [
  'system',
  'search',
  'maps',
  'notes',
  'code'
];

const ChatRequestSchema = z.object({
  uid: z.string().trim().min(3).max(128),
  modelId: z.string().trim().min(3).max(160),
  message: z.string().min(1).max(RATE_LIMIT_CONFIG.maxMessageLength),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(8000)
      })
    )
    .max(12)
    .default([]),
  connectedProviders: z
    .array(z.enum(ALL_CONNECTOR_IDS))
    .default(DEFAULT_ENABLED_CONNECTORS),
  chatId: z.string().trim().min(1).max(128).optional(),
  runId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]{6,80}$/)
    .optional()
});

const ConfirmActionSchema = z.object({
  uid: z.string().min(3).max(128),
  actionId: z.string().min(4).max(120),
  decision: z.enum(['approve', 'reject']),
  toolName: z.string().min(2).max(80),
  argsPreview: z.string().min(2).max(8000),
  argsHash: z.string().length(64),
  serverSignature: z.string().length(64),
  expiresAtMs: z.number().int().positive(),
  connectedProviders: z.array(z.enum(ALL_CONNECTOR_IDS)).max(24).optional()
});

const EncryptDemoSchema = z.object({
  uid: z.string().min(3).max(128),
  provider: z.enum(['gmail', 'calendar', 'drive', 'docs', 'tasks']),
  token: z.string().min(5).max(4096)
});

const RetryToolCallSchema = z.object({
  uid: z.string().min(3).max(128),
  toolName: z.string().min(2).max(80),
  args: z.union([z.record(z.string(), z.unknown()), z.string()]).optional(),
  fallbackPrompt: z.string().max(4000).optional(),
  chatId: z.string().min(1).max(128).optional()
});

const ServerRegisterSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254),
  password: z.string().min(6, 'Password must be at least 6 characters long.').max(128),
  displayName: z.string().trim().min(1).max(80).optional()
});

const ServerLoginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address.').max(254),
  password: z.string().min(1, 'Password is required.').max(128)
});

const ShareCreateSchema = z.object({
  shareId: z
    .string()
    .trim()
    .regex(/^shr_[a-zA-Z0-9_-]{6,64}$/)
    .optional(),
  chatId: z.string().trim().min(2).max(128),
  title: z.string().trim().min(1).max(160),
  modelId: z.string().trim().min(2).max(160),
  modelLabel: z.string().trim().min(1).max(120),
  authorName: z.string().trim().min(1).max(100),
  messages: z
    .array(
      z.object({
        messageId: z.string().min(1).max(128),
        role: z.enum(['user', 'assistant']),
        content: z.string().max(15000),
        modelId: z.string().max(160),
        toolTraceSummary: z.string().max(4000).optional()
      })
    )
    .max(100)
});

export const app = express();

app.use('/api', (req, res, next) => {
  if (req.path === '/health' || req.path === '/api/health') {
    next();
    return;
  }
  try {
    assertDurableStoreReady();
    next();
  } catch (err) {
    sendCustomError(
      req,
      res,
      new AppError({
        code: 'INTERNAL_SERVER_ERROR',
        statusCode: 503,
        title: 'Durable storage unavailable',
        message: err instanceof Error ? err.message : 'Durable storage is required in production.',
        hint: 'Set FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY, or FIREBASE_SERVICE_ACCOUNT_JSON.'
      })
    );
  }
});

const EMAIL_VERIFICATION_EXEMPT_PATHS = new Set([
  '/health',
  '/api/health',
  '/auth/register',
  '/api/auth/register',
  '/auth/login',
  '/api/auth/login',
  '/auth/logout',
  '/api/auth/logout',
  '/auth/session',
  '/api/auth/session',
  '/auth/signin-status',
  '/api/auth/signin-status',
  '/auth/signin-check',
  '/api/auth/signin-check',
  '/auth/otp/request',
  '/api/auth/otp/request',
  '/auth/otp/verify',
  '/api/auth/otp/verify'
]);

app.use('/api', async (req, res, next) => {
  const pathName = req.path;
  if (
    EMAIL_VERIFICATION_EXEMPT_PATHS.has(pathName) ||
    pathName.startsWith('/shares/') ||
    pathName.startsWith('/api/shares/')
  ) {
    next();
    return;
  }

  const verified = await verifyFirebaseIdTokenHeader({
    idTokenHeader: getIdTokenHeader(req),
    cookieHeader: req.headers.cookie,
    requestContext: buildRequestSecurityContext(req)
  });
  if (verified.valid && (verified.emailVerified !== true || verified.otpVerified !== true)) {
    sendCustomError(
      req,
      res,
      createForbiddenError(
        'Verify your email address before using this workspace.',
        'EMAIL_NOT_VERIFIED',
        'Enter the 6-digit code sent to your email, then try again.'
      )
    );
    return;
  }
  next();
});

const PORT = Number(process.env.PORT) || 3000;

app.disable('x-powered-by');
const configuredProxyHops = resolveConfiguredTrustProxyHops();
if (configuredProxyHops > 0) {
  app.set('trust proxy', configuredProxyHops);
}
app.use(express.json({ limit: '256kb' }));

app.use((req, res, next) => {
  if (isBlockedPublicPath(req.path)) {
    res.status(404).json({ ok: false, error: 'Not found.' });
    return;
  }
  next();
});

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Content-Security-Policy', buildContentSecurityPolicyHeader());
    if (process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL) || isRequestSecure(req)) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      const method = req.method.toUpperCase();
      if (method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
        const originCheck = verifyRequestOriginAndContext(buildRequestSecurityContext(req));
        if (!originCheck.allowed) {
          sendCustomError(
            req,
            res,
            createForbiddenError(
              originCheck.reason || 'Cross-origin state-changing request rejected.',
              'FORBIDDEN_ORIGIN',
              'Reload the workspace application from its primary origin and try again.'
            )
          );
          return;
        }
      }
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      status: 'operational'
    });
  });

  app.get('/api/auth/signin-status', (req, res) => {
    const identifier = extractClientIp(req);
    const status = getEndpointRateLimitSnapshot({
      bucket: 'signin',
      identifier
    });
    res.json({
      ok: true,
      allowed: status.allowed,
      limit: status.limit,
      remaining: status.remaining,
      retryAfterSec: status.retryAfterSec,
      windowSec: Math.round(SIGN_IN_LIMIT_CONFIG.windowMs / 1000)
    });
  });

  app.post('/api/auth/signin-check', (req, res) => {
    if (!enforceRateLimitBucket(req, res, 'signin')) {
      return;
    }
    const identifier = extractClientIp(req);
    const status = getEndpointRateLimitSnapshot({
      bucket: 'signin',
      identifier
    });
    res.json({
      ok: true,
      allowed: true,
      limit: status.limit,
      remaining: status.remaining,
      retryAfterSec: status.retryAfterSec,
      windowSec: Math.round(SIGN_IN_LIMIT_CONFIG.windowMs / 1000)
    });
  });

  app.post('/api/auth/register', async (req, res) => {
    if (!enforceRateLimitBucket(req, res, 'signin')) {
      return;
    }
    if (!enforceRateLimitBucket(req, res, 'auth')) {
      return;
    }

    const parsed = ServerRegisterSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]?.message || 'Invalid registration details.';
      sendCustomError(req, res, createValidationError(issue));
      return;
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    if (serverAuthAccountsByEmail.has(normalizedEmail)) {
      sendCustomError(
        req,
        res,
        createConflictError(
          'An account with this email already exists. Switch to "Sign In" to log in.',
          'AUTH_ACCOUNT_EXISTS'
        )
      );
      return;
    }

    if (serverAuthAccountsByEmail.size >= MAX_STORE_ENTRIES) {
      sendCustomError(
        req,
        res,
        new AppError({
          code: 'INTERNAL_SERVER_ERROR',
          statusCode: 503,
          title: 'Account storage full',
          message: 'New registrations are paused because the local account store is full.',
          hint: 'Existing accounts are kept. An operator must move accounts to a shared store before more can be created.'
        })
      );
      return;
    }

    const uid = `usr_${crypto.createHash('sha256').update(normalizedEmail).digest('hex').slice(0, 20)}`;
    const displayName =
      parsed.data.displayName || normalizedEmail.split('@')[0] || 'Workspace Operator';
    const { salt, hash } = await hashPasswordScrypt(parsed.data.password);

    const account: ServerAuthAccount = {
      uid,
      email: normalizedEmail,
      displayName,
      passwordSalt: salt,
      passwordHash: hash,
      createdAt: new Date().toISOString(),
      emailVerified: false,
      otpVerified: false
    };

    serverAuthAccountsByEmail.set(normalizedEmail, account);
    persistServerAuthAccounts();
    await saveAuthAccount(account);
    await recordConsent(uid, normalizedEmail);
    acceptedConsentUids.add(uid);
    acceptedConsentEmails.add(normalizedEmail);

    const sessionToken = createServerSessionToken({
      uid,
      email: normalizedEmail,
      displayName,
      emailVerified: false,
      otpVerified: false,
      originHost: resolveRequestHost(req),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined
    });
    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(sessionToken, {
        maxAgeSec: 7 * 24 * 3600,
        isSecure: isRequestSecure(req)
      })
    );

    res.json({
      ok: true,
      user: {
        uid,
        email: normalizedEmail,
        displayName,
        emailVerified: false,
        otpVerified: false,
        isServerSession: true
      }
    });
  });

  app.post('/api/auth/login', async (req, res) => {
    if (!enforceRateLimitBucket(req, res, 'signin')) {
      return;
    }
    if (!enforceRateLimitBucket(req, res, 'auth')) {
      return;
    }

    const parsed = ServerLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      const issue = parsed.error.issues[0]?.message || 'Invalid login payload.';
      sendCustomError(req, res, createValidationError(issue));
      return;
    }

    const normalizedEmail = parsed.data.email.toLowerCase();
    const existing =
      serverAuthAccountsByEmail.get(normalizedEmail) || (await loadAuthAccount(normalizedEmail));
    if (existing) {
      serverAuthAccountsByEmail.set(normalizedEmail, existing);
    }
    const passwordOk = existing
      ? await verifyPasswordScrypt(
          parsed.data.password,
          existing.passwordSalt,
          existing.passwordHash
        )
      : false;
    if (!existing) {
      await burnPasswordCheck(parsed.data.password);
    }
    if (!existing || !passwordOk) {
      sendCustomError(
        req,
        res,
        createAuthError(
          'Invalid email or password.',
          'AUTH_INVALID_CREDENTIALS',
          'Check the email and password, or create an account first.'
        )
      );
      return;
    }

    const sessionToken = createServerSessionToken({
      uid: existing.uid,
      email: existing.email,
      displayName: existing.displayName,
      emailVerified: existing.emailVerified === true,
      otpVerified: existing.otpVerified === true,
      originHost: resolveRequestHost(req),
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined
    });

    res.setHeader(
      'Set-Cookie',
      buildSessionCookieHeader(sessionToken, {
        maxAgeSec: 7 * 24 * 3600,
        isSecure: isRequestSecure(req)
      })
    );

    res.json({
      ok: true,
      user: {
        uid: existing.uid,
        email: existing.email,
        displayName: existing.displayName,
        emailVerified: existing.emailVerified === true,
        otpVerified: existing.otpVerified === true,
        isServerSession: true
      }
    });
  });

  app.post('/api/auth/otp/request', async (req, res) => {
    if (!enforceRateLimitBucket(req, res, 'auth')) {
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!isValidEmailAddress(email)) {
      sendCustomError(req, res, createValidationError('A valid email address is required.'));
      return;
    }

    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid || !verified.email) {
      sendCustomError(req, res, createAuthError(verified.reason || 'Sign in before requesting a verification code.'));
      return;
    }
    if (verified.email !== email) {
      sendCustomError(req, res, createForbiddenError('Verification codes can only be requested for the signed-in email.'));
      return;
    }
    if (verified.emailVerified === true && verified.otpVerified === true) {
      res.json({ ok: true, alreadyVerified: true, cooldownSec: 0 });
      return;
    }

    if (isProductionRuntime() && !isOtpMailConfigured()) {
      sendCustomError(
        req,
        res,
        new AppError({
          code: 'INTERNAL_SERVER_ERROR',
          statusCode: 503,
          title: 'Email delivery unavailable',
          message: 'Verification email delivery is not configured.',
          hint: 'Set RESEND_API_KEY and OTP_FROM_EMAIL.'
        })
      );
      return;
    }

    const now = Date.now();
    const ipKey = `ip:${extractClientIp(req)}`;
    const emailKey = `email:${email}`;
    let emailRate: Awaited<ReturnType<typeof loadOtpRate>>;
    let ipRate: Awaited<ReturnType<typeof loadOtpRate>>;
    let existingOtp: Awaited<ReturnType<typeof loadOtpRecord>>;
    try {
      [emailRate, ipRate, existingOtp] = await Promise.all([
        loadOtpRate(emailKey),
        loadOtpRate(ipKey),
        loadOtpRecord(email)
      ]);
    } catch (err) {
      console.error('[otp] Failed to load verification state.', err instanceof Error ? err.message : 'unknown error');
      sendCustomError(
        req,
        res,
        new AppError({
          code: 'INTERNAL_SERVER_ERROR',
          statusCode: 503,
          title: 'Verification unavailable',
          message: 'Unable to start email verification right now.',
          hint: 'Retry in a minute. If this continues, contact support.'
        })
      );
      return;
    }

    const emailTimestamps = (emailRate?.timestamps || []).filter((ts) => now - ts < OTP_EMAIL_WINDOW_MS);
    const ipTimestamps = (ipRate?.timestamps || []).filter((ts) => now - ts < OTP_IP_WINDOW_MS);
    if (existingOtp && now - existingOtp.lastSentAtMs < OTP_RESEND_COOLDOWN_MS) {
      sendCustomError(
        req,
        res,
        new AppError({
          code: 'RATE_LIMIT_EXCEEDED',
          statusCode: 429,
          title: 'Please wait before requesting another code',
          message: 'A verification code was sent recently.',
          hint: 'Wait 60 seconds before requesting a new code.',
          retryAfterSec: Math.ceil((OTP_RESEND_COOLDOWN_MS - (now - existingOtp.lastSentAtMs)) / 1000)
        })
      );
      return;
    }
    if (emailTimestamps.length >= OTP_EMAIL_MAX_REQUESTS || ipTimestamps.length >= OTP_IP_MAX_REQUESTS) {
      sendCustomError(
        req,
        res,
        new AppError({
          code: 'RATE_LIMIT_EXCEEDED',
          statusCode: 429,
          title: 'Too many verification requests',
          message: 'Too many verification codes were requested.',
          hint: 'Wait a few minutes and try again.',
          retryAfterSec: 60
        })
      );
      return;
    }

    const code = generateOtpCode();
    try {
      await saveOtpRecord({
        email,
        uid: verified.uid,
        codeHash: hashOtpCode(email, code),
        expiresAtMs: now + OTP_TTL_MS,
        attempts: 0,
        createdAtMs: now,
        lastSentAtMs: now
      });
      await saveOtpRate(emailKey, { timestamps: [...emailTimestamps, now], lastSentAtMs: now });
      await saveOtpRate(ipKey, { timestamps: [...ipTimestamps, now], lastSentAtMs: now });
    } catch (err) {
      console.error('[otp] Failed to persist verification state.', err instanceof Error ? err.message : 'unknown error');
      sendCustomError(
        req,
        res,
        new AppError({
          code: 'INTERNAL_SERVER_ERROR',
          statusCode: 503,
          title: 'Verification unavailable',
          message: 'Unable to start email verification right now.',
          hint: 'Retry in a minute. If this continues, contact support.'
        })
      );
      return;
    }

    try {
      await sendOtpEmail({ to: email, code });
    } catch (err) {
      console.error('[otp] Verification email send failed.', err instanceof Error ? err.message : 'unknown error');
      sendCustomError(
        req,
        res,
        new AppError({
          code: 'UPSTREAM_PROVIDER_ERROR',
          statusCode: 502,
          title: 'Verification email failed',
          message: err instanceof Error ? err.message : 'Unable to send the verification email.',
          hint: 'Retry in a minute. If this continues, contact support.'
        })
      );
      return;
    }

    res.json({
      ok: true,
      cooldownSec: 60,
      expiresInSec: Math.round(OTP_TTL_MS / 1000),
      ...(shouldExposeTestOtp() ? { testOtp: code } : {})
    });
  });

  app.post('/api/auth/otp/verify', async (req, res) => {
    if (!enforceRateLimitBucket(req, res, 'auth')) {
      return;
    }

    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    if (!isValidEmailAddress(email) || !isValidOtpCode(code)) {
      sendCustomError(req, res, createValidationError('A valid email and 6-digit code are required.'));
      return;
    }

    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid || !verified.email) {
      sendCustomError(req, res, createAuthError(verified.reason || 'Sign in before verifying your email.'));
      return;
    }
    if (verified.email !== email) {
      sendCustomError(req, res, createForbiddenError('This verification code does not belong to the signed-in email.'));
      return;
    }

    const result = await consumeOtpVerification({
      email,
      codeHash: hashOtpCode(email, code),
      nowMs: Date.now(),
      maxAttempts: OTP_MAX_ATTEMPTS,
      hashesMatch: otpHashesMatch
    });
    if (result !== 'ok') {
      sendCustomError(
        req,
        res,
        createForbiddenError(
          result === 'locked'
            ? 'Too many incorrect codes. Request a new verification email.'
            : result === 'expired'
              ? 'This verification code has expired. Request a new one.'
              : 'The verification code is incorrect.',
          'FORBIDDEN_ACTION',
          'Request a new code if this one expired or was locked after 5 attempts.'
        )
      );
      return;
    }

    const adminAuth = getAdminAuth();
    if (adminAuth && !verified.uid.startsWith('usr_')) {
      await adminAuth.updateUser(verified.uid, { emailVerified: true });
      const firebaseUser = await adminAuth.getUser(verified.uid);
      await adminAuth.setCustomUserClaims(verified.uid, {
        ...(firebaseUser.customClaims || {}),
        otpVerified: true
      });
    }

    const account =
      (await markAuthAccountVerified(email)) ||
      [...serverAuthAccountsByEmail.values()].find((item) => item.email === email) ||
      null;
    if (account) {
      account.emailVerified = true;
      account.otpVerified = true;
      serverAuthAccountsByEmail.set(email, account);
      persistServerAuthAccounts();
      const sessionToken = createServerSessionToken({
        uid: account.uid,
        email: account.email,
        displayName: account.displayName,
        emailVerified: true,
        otpVerified: true,
        originHost: resolveRequestHost(req),
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : undefined
      });
      res.setHeader(
        'Set-Cookie',
        buildSessionCookieHeader(sessionToken, {
          maxAgeSec: 7 * 24 * 3600,
          isSecure: isRequestSecure(req)
        })
      );
    }

    res.json({
      ok: true,
      emailVerified: true,
      otpVerified: true,
      refreshIdToken: true
    });
  });

  app.post('/api/auth/logout', (req, res) => {
    if (!enforceRateLimitBucket(req, res, 'auth')) {
      return;
    }
    res.setHeader(
      'Set-Cookie',
      buildClearSessionCookieHeader({ isSecure: isRequestSecure(req) })
    );
    res.json({ ok: true });
  });

  app.get('/api/auth/session', async (req, res) => {
    if (!enforceRateLimitBucket(req, res, 'auth')) {
      return;
    }
    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid) {
      res.json({ ok: true, user: null });
      return;
    }
    const account = [...serverAuthAccountsByEmail.values()].find((item) => item.uid === verified.uid);
    const isServerSession = Boolean(account || verified.displayName);
    if (!isServerSession) {
      res.json({ ok: true, user: null });
      return;
    }
    res.json({
      ok: true,
      user: {
        uid: verified.uid,
        email: verified.email || account?.email || null,
        displayName: verified.displayName || account?.displayName || 'Workspace Operator',
        emailVerified: verified.emailVerified === true || account?.emailVerified === true,
        otpVerified: verified.otpVerified === true || account?.otpVerified === true,
        isServerSession: true
      }
    });
  });

  app.get('/api/auth/consent', async (req, res) => {
    if (!enforceRateLimitBucket(req, res, 'consent')) {
      return;
    }

    const uid = typeof req.query.uid === 'string' ? req.query.uid.trim() : '';
    const email =
      typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';

    if (!uid && !email) {
      sendCustomError(
        req,
        res,
        createValidationError('A valid uid or email query parameter is required.')
      );
      return;
    }

    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      expectedUid: uid || undefined,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid) {
      sendCustomError(
        req,
        res,
        createAuthError(
          verified.reason || 'Authentication required to query account consent status.',
          'AUTH_REQUIRED'
        )
      );
      return;
    }
    if (email && verified.email && email !== verified.email) {
      sendCustomError(
        req,
        res,
        createForbiddenError('Consent status can only be read for the signed-in account.')
      );
      return;
    }

    const accepted =
      (await hasConsent(verified.uid, verified.email || undefined)) ||
      acceptedConsentUids.has(verified.uid) ||
      (Boolean(verified.email) && acceptedConsentEmails.has(verified.email as string));

    res.json({ ok: true, accepted });
  });

  app.post('/api/auth/consent', async (req, res) => {
    if (!enforceRateLimitBucket(req, res, 'consent')) {
      return;
    }

    const uid = typeof req.body?.uid === 'string' ? req.body.uid.trim().slice(0, 128) : '';
    const email =
      typeof req.body?.email === 'string'
        ? req.body.email.trim().toLowerCase().slice(0, 254)
        : '';

    if (!uid && !email) {
      sendCustomError(
        req,
        res,
        createValidationError('Either uid or email is required to record legal consent.')
      );
      return;
    }

    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      expectedUid: uid || undefined,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid) {
      sendCustomError(
        req,
        res,
        createAuthError(
          verified.reason || 'Authentication required to update legal consent.',
          'AUTH_REQUIRED'
        )
      );
      return;
    }
    if (email && verified.email && email !== verified.email) {
      sendCustomError(
        req,
        res,
        createForbiddenError('Consent can only be recorded for the signed-in account.')
      );
      return;
    }

    if (acceptedConsentUids.size >= MAX_STORE_ENTRIES && !acceptedConsentUids.has(verified.uid)) {
      sendCustomError(
        req,
        res,
        new AppError({
          code: 'INTERNAL_SERVER_ERROR',
          statusCode: 503,
          title: 'Consent store full',
          message: 'Consent could not be recorded because the in-memory store is full.',
          hint: 'Retry after the server restarts with a durable consent store.'
        })
      );
      return;
    }
    acceptedConsentUids.add(verified.uid);
    if (verified.email) {
      acceptedConsentEmails.add(verified.email);
    }
    await recordConsent(verified.uid, verified.email || undefined);
    res.json({ ok: true, accepted: true });
  });

  app.get('/api/models', async (req, res) => {
    const uid = typeof req.query.uid === 'string' ? req.query.uid.trim() : undefined;
    if (!enforceRateLimitBucket(req, res, 'models', uid)) {
      return;
    }

    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      expectedUid: uid,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid) {
      sendCustomError(
        req,
        res,
        createAuthError(
          verified.reason || 'Authentication is required to access model catalog and quota telemetry.',
          'AUTH_REQUIRED'
        )
      );
      return;
    }

    const snapshot = getUserModelUsageSnapshot(verified.uid);
    const liveCatalog = await getLiveMergedModelCatalog({
      forceRefresh: req.query.refresh === '1'
    });

    res.json({
      models: buildModelsListForUser(verified.uid, liveCatalog),
      tools: [
        ...ALL_TOOLS.map((t) => ({
          name: t.name,
          connector: t.connector,
          description: t.description,
          risk: t.risk,
          requiredScopes: t.requiredScopes
        })),
        { name: 'glob', connector: 'code', description: 'Find workspace files by pattern.', risk: 'read', requiredScopes: [] },
        { name: 'grep', connector: 'code', description: 'Search workspace file contents.', risk: 'read', requiredScopes: [] },
        { name: 'read', connector: 'code', description: 'Read a workspace file.', risk: 'read', requiredScopes: [] },
        { name: 'edit', connector: 'code', description: 'Edit a workspace file.', risk: 'write', requiredScopes: [] },
        { name: 'write', connector: 'code', description: 'Write a workspace file.', risk: 'write', requiredScopes: [] },
        { name: 'bash', connector: 'code', description: 'Run sandboxed workspace checks.', risk: 'write', requiredScopes: [] }
      ],
      connectorTokens: await listConnectorTokenStatus(verified.uid),
      limits: RATE_LIMIT_CONFIG,
      providerLimits24h: PROVIDER_DAILY_LIMITS_24H,
      quota: snapshot
    });
  });

  app.post('/api/quota/reset', async (req, res) => {
    const uid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : undefined;
    if (!enforceRateLimitBucket(req, res, 'models', uid)) {
      return;
    }

    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      expectedUid: uid,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid) {
      sendCustomError(
        req,
        res,
        createAuthError(
          verified.reason || 'Authentication required to reset usage quota.',
          'AUTH_REQUIRED'
        )
      );
      return;
    }

    sendCustomError(
      req,
      res,
      createForbiddenError(
        'Usage quota cannot be cleared by the client.',
        'FORBIDDEN_ACTION',
        'Daily limits reset automatically at 00:00 UTC.'
      )
    );
  });

  app.post('/api/shares', async (req, res) => {
    if (!enforceRateLimitBucket(req, res, 'shares')) {
      return;
    }

    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid) {
      sendCustomError(
        req,
        res,
        createAuthError(
          verified.reason || 'You must be signed in to create a shared conversation link.',
          'AUTH_REQUIRED'
        )
      );
      return;
    }

    const parsed = ShareCreateSchema.safeParse(req.body);
    if (!parsed.success) {
      sendCustomError(
        req,
        res,
        createValidationError('Invalid conversation snapshot payload for sharing.')
      );
      return;
    }

    const data = parsed.data;
    const nowIso = new Date().toISOString();
    const existing =
      (await findShareByOwnerChat(verified.uid, data.chatId)) ||
      [...sharedChatsStore.values()].find(
        (item) => item.ownerUid === verified.uid && item.chatId === data.chatId
      );
    const shareId = existing?.shareId || `shr_${crypto.randomBytes(16).toString('hex')}`;

    if (!existing && sharedChatsStore.size >= MAX_STORE_ENTRIES) {
      sendCustomError(
        req,
        res,
        new AppError({
          code: 'INTERNAL_SERVER_ERROR',
          statusCode: 503,
          title: 'Share store full',
          message: 'A new share link could not be created because the store is full.',
          hint: 'Update an existing shared chat or retry after older links expire.'
        })
      );
      return;
    }

    const snapshot: SharedChatSnapshot = {
      shareId,
      ownerUid: verified.uid,
      chatId: data.chatId,
      title: data.title,
      modelId: data.modelId,
      modelLabel: data.modelLabel,
      authorName: data.authorName,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
      messages: data.messages
    };

    sharedChatsStore.set(shareId, snapshot);
    await saveShare(snapshot);
    res.json({ ok: true, shareId, share: publicShareSnapshot(snapshot) });
  });

  app.get('/api/shares/:shareId', async (req, res) => {
    if (!enforceRateLimitBucket(req, res, 'shares')) {
      return;
    }

    const shareId = typeof req.params.shareId === 'string' ? req.params.shareId.trim() : '';
    if (!shareId || !/^shr_[a-zA-Z0-9_-]{6,64}$/.test(shareId)) {
      sendCustomError(
        req,
        res,
        createValidationError(
          'Invalid shared conversation identifier format.',
          'Verify that the share URL was copied completely.'
        )
      );
      return;
    }

    const snapshot = (await loadShare(shareId)) || sharedChatsStore.get(shareId);
    if (!snapshot) {
      sendCustomError(
        req,
        res,
        createNotFoundError(
          'Shared conversation not found or has expired.',
          'RESOURCE_NOT_FOUND',
          'Ask the conversation author to generate an updated share link.'
        )
      );
      return;
    }
    res.json({ ok: true, share: publicShareSnapshot(snapshot) });
  });

  app.get('/api/coding/workspace', async (req, res) => {
    const uid = typeof req.query.uid === 'string' ? req.query.uid.trim() : '';
    const chatId = typeof req.query.chatId === 'string' ? req.query.chatId.trim() : 'default';
    if (!uid) {
      sendCustomError(req, res, createValidationError('uid is required to load the coding workspace.'));
      return;
    }
    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      expectedUid: uid,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid) {
      sendCustomError(
        req,
        res,
        createAuthError(verified.reason || 'Authentication is required to load the coding workspace.', 'AUTH_REQUIRED')
      );
      return;
    }
    const sessionId = `${verified.uid}:${chatId || 'default'}`;
    const snapshot = snapshotCodingWorkspace(verified.uid);
    res.json({
      files: snapshot.files,
      todos: getSessionTodos(sessionId),
      plan: getSessionPlan(sessionId)
    });
  });

  app.get('/api/coding/file', async (req, res) => {
    const uid = typeof req.query.uid === 'string' ? req.query.uid.trim() : '';
    const filePath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    if (!uid || !filePath) {
      sendCustomError(req, res, createValidationError('uid and path are required to read a coding workspace file.'));
      return;
    }
    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      expectedUid: uid,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid) {
      sendCustomError(
        req,
        res,
        createAuthError(verified.reason || 'Authentication is required to read a coding workspace file.', 'AUTH_REQUIRED')
      );
      return;
    }
    try {
      const file = readScratchFile(verified.uid, filePath);
      res.json({ path: file.path, content: file.content, updatedAtMs: file.updatedAtMs });
    } catch (error) {
      sendCustomError(
        req,
        res,
        createNotFoundError(error instanceof Error ? error.message : 'Workspace file was not found.')
      );
    }
  });

  app.post('/api/chat', async (req, res) => {
    try {
      const parsed = ChatRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        const formattedIssues = parsed.error.issues
          .map((i) => `${i.path.join('.') || 'payload'}: ${i.message}`)
          .join(' | ');
        sendCustomError(
          req,
          res,
          createValidationError(
            `Invalid request payload: ${formattedIssues}`,
            'Ensure your prompt is between 1 and 16,000 characters and a valid AI model is selected.'
          )
        );
        return;
      }

      const { uid, modelId, message, history, connectedProviders, chatId, runId } = parsed.data;

      if (!enforceRateLimitBucket(req, res, 'chat', uid)) {
        return;
      }

      const idCheck = await verifyFirebaseIdTokenHeader({
        idTokenHeader: getIdTokenHeader(req),
        cookieHeader: req.headers.cookie,
        expectedUid: uid,
        requestContext: buildRequestSecurityContext(req)
      });
      if (!idCheck.valid || !idCheck.uid || idCheck.uid !== uid) {
        sendCustomError(
          req,
          res,
          createAuthError(
            idCheck.reason || 'Authentication verification failed.',
            'AUTH_TOKEN_EXPIRED',
            'Your session token expired or did not match your UID. Sign out and sign back in.'
          )
        );
        return;
      }

      if (isAiKillSwitchEnabled()) {
        sendCustomError(
          req,
          res,
          new AppError({
            code: 'UPSTREAM_PROVIDER_ERROR',
            statusCode: 503,
            title: 'AI gateway disabled',
            message: 'Model invocation is halted by AI_GLOBAL_KILL_SWITCH.',
            hint: 'An operator must clear AI_GLOBAL_KILL_SWITCH before chat can resume.'
          })
        );
        return;
      }

      const actorUid = idCheck.uid;
      const estimatedInputTokens = Math.ceil(
        (message.length + JSON.stringify(history).length) / 4
      );
      await hydrateUserQuota(actorUid);
      const quota = checkAndConsumeRateLimit(actorUid, modelId, estimatedInputTokens);
      await flushUserQuota(actorUid);
      if (!quota.allowed) {
        sendCustomError(
          req,
          res,
          createRateLimitError({
            message: quota.reason || 'Rate limit exceeded.',
            retryAfterSec: quota.retryAfterSec,
            isQuota: true,
            hint: 'Open the Model Selector to pick another active model with remaining 24-hour quota, or wait until 00:00 UTC reset.'
          }),
          {
            quota,
            models: buildModelsListForUser(uid)
          }
        );
        return;
      }

      const authHeader = req.headers.authorization;
      const googleAccessToken =
        typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : null;

      const activeRun = createTemporaryActivityRun({
        uid,
        chatId,
        requestedModelId: modelId,
        runId
      });

      const abortController = new AbortController();
      const onClientClose = () => {
        if (!abortController.signal.aborted) abortController.abort();
      };
      req.on('close', onClientClose);

      const connectorTokens = await loadConnectorTokens(uid);
      const durableChatId = chatId || `chat_${uid}`;
      const result = await runWithAbortSignal(abortController.signal, () =>
        runBoundedAgentLoop({
          uid,
          requestedModelId: modelId,
          history,
          userMessage: message,
          connectedProviders: connectedProviders as ConnectorId[],
          googleAccessToken,
          connectorTokens,
          chatId,
          abortSignal: abortController.signal,
          onActivity: (step) => {
            upsertActivityRunStep(activeRun.runId, step);
          }
        })
      );
      req.off('close', onClientClose);

      finalizeTemporaryActivityRun(activeRun.runId, 'completed', {
        thinkingSummary: result.thinkingSummary
      });

      const additionalTokens = Math.max(0, result.tokensUsed - estimatedInputTokens);
      addActualTokenUsage(uid, additionalTokens);
      await flushUserQuota(uid);
      if (result.pendingAction) {
        await persistIssuedPendingAction({ uid, chatId: durableChatId, pendingAction: result.pendingAction });
      }
      if (Array.isArray(result.auditEntries) && result.auditEntries.length > 0) {
        await persistAuditEntries(uid, durableChatId, result.auditEntries);
      }
      const updatedSnapshot = getUserModelUsageSnapshot(uid);

      const compactTelemetry = {
        domain: result.orchestrator.domain,
        provider: result.orchestrator.provider,
        model: result.orchestrator.model,
        latencyMs: result.orchestrator.latencyMs,
        groundedSourcesCount: result.orchestrator.groundedSourcesCount
      };
      res.setHeader('x-pryzmium-orchestrator', JSON.stringify(compactTelemetry));

      res.json({
        runId: activeRun.runId,
        reply: result.reply,
        usedModelId: result.usedModelId,
        fallbackNotice: result.fallbackNotice,
        tokensUsed: result.tokensUsed,
        toolTraces: result.toolTraces,
        auditEntries: result.auditEntries,
        pendingAction: result.pendingAction,
        orchestrator: result.orchestrator,
        activitySteps: (result.activitySteps || []).map((step) =>
          step.status === 'running' && /generate_image|generating image/i.test(`${step.title} ${step.detail || ''}`)
            ? {
                ...step,
                status: 'error' as const,
                title: step.title === 'Generating image' ? 'generate_image failed' : step.title,
                detail: step.detail && step.detail !== 'generate_image' ? step.detail : 'Image generation failed.'
              }
            : step
        ),
        ...(result.thinkingSummary ? { thinkingSummary: result.thinkingSummary } : {}),
        ...(result.generatedImages && result.generatedImages.length > 0
          ? { generatedImages: dedupeGeneratedImages(result.generatedImages) }
          : {}),
        quota: {
          ...quota,
          requestsToday: updatedSnapshot.requestsToday,
          tokensToday: updatedSnapshot.tokensToday,
          modelCountsToday: updatedSnapshot.modelCountsToday,
          providerCountsToday: updatedSnapshot.providerCountsToday
        },
        models: buildModelsListForUser(uid)
      });
    } catch (err) {
      const uidOnErr = typeof req.body?.uid === 'string' ? req.body.uid : undefined;
      const aborted = err instanceof Error && (err.name === 'AbortError' || /aborted/i.test(err.message));
      if (aborted) {
        if (!res.headersSent) {
          sendCustomError(req, res, err, {
            models: buildModelsListForUser(uidOnErr)
          });
        }
        return;
      }
      console.error('[/api/chat Error]:', redactSensitiveData(err));
      sendCustomError(req, res, err, {
        models: buildModelsListForUser(uidOnErr)
      });
    }
  });

  app.post('/api/chat/stream', async (req, res) => {
    const parsed = ChatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      const formattedIssues = parsed.error.issues
        .map((i) => `${i.path.join('.') || 'payload'}: ${i.message}`)
        .join(' | ');
      sendCustomError(
        req,
        res,
        createValidationError(
          `Invalid request payload: ${formattedIssues}`,
          'Ensure your prompt is between 1 and 16,000 characters and a valid AI model is selected.'
        )
      );
      return;
    }

    const { uid, modelId, message, history, connectedProviders, chatId, runId } = parsed.data;

    if (!enforceRateLimitBucket(req, res, 'chat', uid)) {
      return;
    }

    const idCheck = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      expectedUid: uid,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!idCheck.valid || !idCheck.uid || idCheck.uid !== uid) {
      sendCustomError(
        req,
        res,
        createAuthError(
          idCheck.reason || 'Authentication verification failed.',
          'AUTH_TOKEN_EXPIRED',
          'Your session token expired or did not match your UID. Sign out and sign back in.'
        )
      );
      return;
    }

    if (isAiKillSwitchEnabled()) {
      sendCustomError(
        req,
        res,
        new AppError({
          code: 'UPSTREAM_PROVIDER_ERROR',
          statusCode: 503,
          title: 'AI gateway disabled',
          message: 'Model invocation is halted by AI_GLOBAL_KILL_SWITCH.',
          hint: 'An operator must clear AI_GLOBAL_KILL_SWITCH before chat can resume.'
        })
      );
      return;
    }

    const estimatedInputTokens = Math.ceil(
      (message.length + JSON.stringify(history).length) / 4
    );
    await hydrateUserQuota(uid);
    const quota = checkAndConsumeRateLimit(uid, modelId, estimatedInputTokens);
    await flushUserQuota(uid);
    if (!quota.allowed) {
      sendCustomError(
        req,
        res,
        createRateLimitError({
          message: quota.reason || 'Rate limit exceeded.',
          retryAfterSec: quota.retryAfterSec,
          isQuota: true,
          hint: 'Open the Model Selector to pick another active model with remaining 24-hour quota, or wait until 00:00 UTC reset.'
        }),
        {
          quota,
          models: buildModelsListForUser(uid)
        }
      );
      return;
    }

    const authHeader = req.headers.authorization;
    const googleAccessToken =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : null;

    const activeRun = createTemporaryActivityRun({
      uid,
      chatId,
      requestedModelId: modelId,
      runId
    });

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') {
      res.flushHeaders();
    }

    let streamClosed = false;
    const abortController = new AbortController();
    req.on('close', () => {
      streamClosed = true;
      if (!abortController.signal.aborted) abortController.abort();
    });

    const writeSseEvent = (eventName: string, payload: unknown) => {
      if (streamClosed || res.writableEnded) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    const heartbeatTimer = setInterval(() => {
      if (!streamClosed && !res.writableEnded) {
        res.write(': keepalive\n\n');
      }
    }, 10_000);

    writeSseEvent('run_started', {
      runId: activeRun.runId,
      startedAtMs: activeRun.startedAtMs,
      requestedModelId: modelId
    });

    try {
      const connectorTokens = await loadConnectorTokens(uid);
      const durableChatId = chatId || `chat_${uid}`;
      const result = await runWithAbortSignal(abortController.signal, () =>
        runBoundedAgentLoop({
          uid,
          requestedModelId: modelId,
          history,
          userMessage: message,
          connectedProviders: connectedProviders as ConnectorId[],
          googleAccessToken,
          connectorTokens,
          chatId,
          abortSignal: abortController.signal,
          onActivity: (step) => {
            upsertActivityRunStep(activeRun.runId, step);
            writeSseEvent('activity', {
              runId: activeRun.runId,
              step
            });
          }
        })
      );

      finalizeTemporaryActivityRun(activeRun.runId, streamClosed ? 'stopped' : 'completed', {
        thinkingSummary: result.thinkingSummary
      });

      const additionalTokens = Math.max(0, result.tokensUsed - estimatedInputTokens);
      addActualTokenUsage(uid, additionalTokens);
      await flushUserQuota(uid);
      if (result.pendingAction) {
        await persistIssuedPendingAction({ uid, chatId: durableChatId, pendingAction: result.pendingAction });
      }
      if (Array.isArray(result.auditEntries) && result.auditEntries.length > 0) {
        await persistAuditEntries(uid, durableChatId, result.auditEntries);
      }
      const updatedSnapshot = getUserModelUsageSnapshot(uid);

      const generatedImages = Array.isArray(result.generatedImages)
        ? dedupeGeneratedImages(result.generatedImages)
        : [];
      if (generatedImages.length > 0) {
        for (const image of generatedImages) {
          writeSseEvent('generated_image', {
            id: image.imageId,
            imageId: image.imageId,
            prompt: image.prompt,
            mimeType: image.mimeType,
            dataUri: image.dataUri
          });
        }
      }

      const finalizedActivitySteps = (result.activitySteps || []).map((step) =>
        step.status === 'running' && /generate_image|generating image/i.test(`${step.title} ${step.detail || ''}`)
          ? {
              ...step,
              status: 'error' as const,
              title: step.title === 'Generating image' ? 'generate_image failed' : step.title,
              detail: step.detail && step.detail !== 'generate_image' ? step.detail : 'Image generation failed.'
            }
          : step
      );

      writeSseEvent('result', {
        runId: activeRun.runId,
        reply: result.reply,
        usedModelId: result.usedModelId,
        fallbackNotice: result.fallbackNotice,
        tokensUsed: result.tokensUsed,
        toolTraces: result.toolTraces,
        auditEntries: result.auditEntries,
        pendingAction: result.pendingAction,
        orchestrator: result.orchestrator,
        activitySteps: finalizedActivitySteps,
        ...(result.thinkingSummary ? { thinkingSummary: result.thinkingSummary } : {}),
        ...(generatedImages.length > 0 ? { generatedImages } : {}),
        quota: {
          ...quota,
          requestsToday: updatedSnapshot.requestsToday,
          tokensToday: updatedSnapshot.tokensToday,
          modelCountsToday: updatedSnapshot.modelCountsToday,
          providerCountsToday: updatedSnapshot.providerCountsToday
        },
        models: buildModelsListForUser(uid)
      });
    } catch (err) {
      const aborted =
        abortController.signal.aborted ||
        (err instanceof Error && (err.name === 'AbortError' || /aborted/i.test(err.message)));
      finalizeTemporaryActivityRun(activeRun.runId, aborted ? 'stopped' : 'error');
      if (aborted) {
        writeSseEvent('error', {
          runId: activeRun.runId,
          statusCode: 499,
          title: 'Generation Stopped',
          error: 'The request was cancelled before completion.',
          hint: 'Send a new prompt when you are ready.'
        });
        return;
      }
      console.error('[/api/chat/stream Error]:', redactSensitiveData(err));
      const appErr = normalizeToAppError(err);
      const serialized = appErr.toJSON(req.originalUrl || '/api/chat/stream');
      writeSseEvent('error', {
        runId: activeRun.runId,
        ...serialized,
        models: buildModelsListForUser(uid)
      });
    } finally {
      clearInterval(heartbeatTimer);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.get('/api/runs/:runId', async (req, res) => {
    const runId = typeof req.params.runId === 'string' ? req.params.runId.trim() : '';
    if (!runId || !/^[a-zA-Z0-9_-]{6,80}$/.test(runId)) {
      sendCustomError(req, res, createValidationError('Invalid activity run identifier.'));
      return;
    }

    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid) {
      sendCustomError(
        req,
        res,
        createAuthError(
          verified.reason || 'Sign in to view activity run memory.',
          'AUTH_REQUIRED'
        )
      );
      return;
    }

    const run = getTemporaryActivityRunForUser(runId, verified.uid);
    if (!run) {
      sendCustomError(
        req,
        res,
        createNotFoundError('Activity run not found or expired from temporary memory.')
      );
      return;
    }

    res.json({ ok: true, run });
  });

  app.get('/api/chats/:chatId/runs', async (req, res) => {
    const chatId = typeof req.params.chatId === 'string' ? req.params.chatId.trim() : '';
    if (!chatId || !/^[a-zA-Z0-9_-]{1,128}$/.test(chatId)) {
      sendCustomError(req, res, createValidationError('Invalid chat identifier.'));
      return;
    }

    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid) {
      sendCustomError(
        req,
        res,
        createAuthError(
          verified.reason || 'Sign in to view chat activity run memory.',
          'AUTH_REQUIRED'
        )
      );
      return;
    }

    const runs = listTemporaryActivityRunsForChat(chatId, verified.uid);
    res.json({ ok: true, runs });
  });

  app.post('/api/actions/confirm', async (req, res) => {
    try {
      const parsed = ConfirmActionSchema.safeParse(req.body);
      if (!parsed.success) {
        const formattedIssues = parsed.error.issues
          .map((i) => `${i.path.join('.') || 'payload'}: ${i.message}`)
          .join(' | ');
        sendCustomError(
          req,
          res,
          createValidationError(`Invalid confirmation payload: ${formattedIssues}`)
        );
        return;
      }

      const {
        uid,
        actionId,
        decision,
        toolName,
        argsPreview,
        argsHash,
        serverSignature,
        expiresAtMs,
        connectedProviders
      } = parsed.data;

      if (!enforceRateLimitBucket(req, res, 'tools', uid)) {
        return;
      }

      const idCheck = await verifyFirebaseIdTokenHeader({
        idTokenHeader: getIdTokenHeader(req),
        cookieHeader: req.headers.cookie,
        expectedUid: uid,
        requestContext: buildRequestSecurityContext(req)
      });
      if (!idCheck.valid || !idCheck.uid || idCheck.uid !== uid) {
        sendCustomError(
          req,
          res,
          createAuthError(idCheck.reason || 'Unauthorized confirmation request.')
        );
        return;
      }

      const now = Date.now();
      if (now > expiresAtMs) {
        sendCustomError(
          req,
          res,
          createGoneError('Confirmation card expired (10-minute TTL elapsed).')
        );
        return;
      }

      const sigValid = verifyPendingActionSignature({
        uid,
        actionId,
        toolName,
        argsHash,
        expiresAtMs,
        signature: serverSignature
      });

      if (!sigValid) {
        sendCustomError(
          req,
          res,
          createForbiddenError(
            'Cryptographic signature mismatch. Action arguments may have been tampered with.',
            'SIGNATURE_TAMPERED',
            'Re-run the prompt in a new turn to generate a fresh signed confirmation card.'
          )
        );
        return;
      }

      let rawArgs: Record<string, unknown>;
      try {
        rawArgs = JSON.parse(argsPreview);
      } catch {
        sendCustomError(req, res, createValidationError('Malformed JSON in argsPreview.'));
        return;
      }

      const recomputedHash = computeArgsHash(rawArgs);
      if (recomputedHash !== argsHash) {
        sendCustomError(
          req,
          res,
          createForbiddenError(
            'SHA-256 argsHash mismatch against argsPreview.',
            'SIGNATURE_TAMPERED'
          )
        );
        return;
      }

      const storedPending = await getPendingAction(uid, actionId);
      if (!storedPending) {
        sendCustomError(
          req,
          res,
          createNotFoundError(
            'Pending action was not found on the server.',
            'RESOURCE_NOT_FOUND',
            'Re-run the prompt to generate a fresh confirmation card.'
          )
        );
        return;
      }
      if (
        storedPending.toolName !== toolName ||
        storedPending.argsHash !== argsHash ||
        storedPending.serverSignature !== serverSignature ||
        storedPending.expiresAtMs !== expiresAtMs
      ) {
        sendCustomError(
          req,
          res,
          createForbiddenError(
            'Confirmation payload does not match the server-issued pending action.',
            'SIGNATURE_TAMPERED'
          )
        );
        return;
      }

      const claim = await consumePendingActionAndNonce({
        uid,
        actionId,
        signature: serverSignature,
        nextStatus: decision === 'approve' ? 'executed' : 'rejected',
        expiresAtMs
      });
      if (claim === 'replay' || claim === 'mismatch') {
        sendCustomError(
          req,
          res,
          createConflictError(
            'This confirmation action has already been processed.',
            'FORBIDDEN_ACTION',
            'Each confirmation card can only be approved or rejected once.'
          )
        );
        return;
      }
      if (claim === 'missing') {
        sendCustomError(
          req,
          res,
          createNotFoundError(
            'Pending action was not found on the server.',
            'RESOURCE_NOT_FOUND',
            'Re-run the prompt to generate a fresh confirmation card.'
          )
        );
        return;
      }

      if (decision === 'reject') {
        const rejectLogId = `log_${crypto.randomBytes(8).toString('hex')}`;
        await writeAuditLog({
          logId: rejectLogId,
          uid,
          chatId: storedPending.chatId,
          toolName,
          risk: 'write',
          summary: `User rejected ${toolName}`,
          status: 'rejected',
          durationMs: 0
        });
        res.json({
          status: 'rejected',
          reply: `Action **${toolName}** was rejected by the user. No changes were made.`,
          auditEntry: {
            logId: rejectLogId,
            toolName,
            risk: 'write',
            summary: `User rejected ${toolName}`,
            status: 'rejected',
            durationMs: 0
          }
        });
        return;
      }

      const toolDef = getToolByName(toolName);
      if (!toolDef) {
        sendCustomError(
          req,
          res,
          createNotFoundError(
            `Tool "${toolName}" is not registered.`,
            'TOOL_NOT_REGISTERED',
            'Verify that the connector for this tool is enabled.'
          )
        );
        return;
      }

      if (!isHitlConfirmableRisk(toolDef.risk)) {
        sendCustomError(
          req,
          res,
          createForbiddenError(
            `Tool "${toolDef.name}" is not eligible for confirmation execution.`,
            'FORBIDDEN_ACTION',
            'Only write and destructive tools can be approved from a confirmation card.'
          )
        );
        return;
      }

      const validated = toolDef.zodSchema.safeParse(rawArgs);
      if (!validated.success) {
        sendCustomError(
          req,
          res,
          createValidationError('Confirmed arguments failed schema validation.')
        );
        return;
      }

      const authHeader = req.headers.authorization;
      const googleAccessToken =
        typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : null;
      const connectorTokens = await loadConnectorTokens(uid);
      const enablement = evaluateConfirmConnectorEnablement({
        connector: toolDef.connector,
        connectedProviders: connectedProviders as ConnectorId[] | undefined,
        googleAccessToken,
        connectorTokens
      });
      if (!enablement.ok) {
        sendCustomError(
          req,
          res,
          createForbiddenError(
            enablement.reason,
            'FORBIDDEN_ACTION',
            'Enable the required connector in Connections and retry the confirmation.'
          )
        );
        return;
      }

      const start = Date.now();
      const execResult = await toolDef.execute(validated.data, {
        uid,
        googleAccessToken,
        connectorTokens,
        connectedProviders: (connectedProviders as ConnectorId[] | undefined) || [toolDef.connector]
      });
      const durationMs = Date.now() - start;

      if (!execResult.ok) {
        const errorLogId = `log_${crypto.randomBytes(8).toString('hex')}`;
        await writeAuditLog({
          logId: errorLogId,
          uid,
          chatId: storedPending.chatId,
          toolName: toolDef.name,
          risk: toolDef.risk,
          summary: redactSensitiveData(execResult.auditSummary),
          status: 'error',
          durationMs
        });
        sendCustomError(
          req,
          res,
          new AppError({
            code: 'TOOL_EXECUTION_FAILED',
            statusCode: 502,
            title: `Tool Execution Failed (${toolDef.name})`,
            message: execResult.error || `Failed to execute ${toolDef.name}.`,
            hint: 'Ensure Google Workspace OAuth is connected and has sufficient permissions.'
          }),
          {
            status: 'error',
            auditEntry: {
              logId: errorLogId,
              toolName: toolDef.name,
              risk: toolDef.risk,
              summary: redactSensitiveData(execResult.auditSummary),
              status: 'error',
              durationMs
            }
          }
        );
        return;
      }

      const executedLogId = `log_${crypto.randomBytes(8).toString('hex')}`;
      await writeAuditLog({
        logId: executedLogId,
        uid,
        chatId: storedPending.chatId,
        toolName: toolDef.name,
        risk: toolDef.risk,
        summary: redactSensitiveData(execResult.auditSummary),
        status: 'executed',
        durationMs
      });
      res.json({
        status: 'executed',
        reply: `Confirmed action **${toolDef.name}** executed: ${redactSensitiveData(execResult.auditSummary)}`,
        data: execResult.data,
        auditEntry: {
          logId: executedLogId,
          toolName: toolDef.name,
          risk: toolDef.risk,
          summary: redactSensitiveData(execResult.auditSummary),
          status: 'executed',
          durationMs
        }
      });
    } catch (err) {
      sendCustomError(req, res, err);
    }
  });

  app.post('/api/tools/retry', async (req, res) => {
    try {
      const parsed = RetryToolCallSchema.safeParse(req.body);
      if (!parsed.success) {
        sendCustomError(req, res, createValidationError('Invalid tool retry payload.'));
        return;
      }

      const { uid, toolName, args, fallbackPrompt } = parsed.data;

      if (!enforceRateLimitBucket(req, res, 'tools', uid)) {
        return;
      }

      const idCheck = await verifyFirebaseIdTokenHeader({
        idTokenHeader: getIdTokenHeader(req),
        cookieHeader: req.headers.cookie,
        expectedUid: uid,
        requestContext: buildRequestSecurityContext(req)
      });
      if (!idCheck.valid || !idCheck.uid || idCheck.uid !== uid) {
        sendCustomError(
          req,
          res,
          createAuthError(idCheck.reason || 'Unauthorized tool retry request.')
        );
        return;
      }

      const toolDef = getToolByName(toolName);
      if (!toolDef) {
        sendCustomError(
          req,
          res,
          createNotFoundError(
            `Tool "${toolName}" is not registered.`,
            'TOOL_NOT_REGISTERED'
          )
        );
        return;
      }

      let candidateArgs: Record<string, unknown> = {};
      if (typeof args === 'string' && args.trim()) {
        try {
          candidateArgs = JSON.parse(args) as Record<string, unknown>;
        } catch {
          candidateArgs = {};
        }
      } else if (args && typeof args === 'object') {
        candidateArgs = args;
      }

      if (Object.keys(candidateArgs).length === 0 && fallbackPrompt) {
        const cleaned = fallbackPrompt.trim().slice(0, 300);
        if (
          toolName === 'google_search_grounding' ||
          toolName === 'google_maps_grounding' ||
          toolName === 'google_maps_places' ||
          toolName === 'gmail_search' ||
          toolName === 'gmail_search_messages' ||
          toolName === 'drive_search_files'
        ) {
          candidateArgs = { query: cleaned };
        }
      }

      const validated = toolDef.zodSchema.safeParse(candidateArgs);
      if (!validated.success) {
        const issueText = validated.error.issues
          .map((i) => `${i.path.join('.') || 'args'}: ${i.message}`)
          .join('; ');
        sendCustomError(
          req,
          res,
          createValidationError(
            `Cannot retry ${toolDef.name} — original arguments failed validation (${issueText}).`
          )
        );
        return;
      }

      if (toolDef.risk === 'write' || toolDef.risk === 'destructive') {
        const actionId = `act_${crypto.randomBytes(10).toString('hex')}`;
        const argsPreview = canonicalizeArgs(validated.data);
        const argsHash = computeArgsHash(validated.data);
        const expiresAtMs = Date.now() + 10 * 60 * 1000;
        const serverSignature = signPendingAction({
          uid,
          actionId,
          toolName: toolDef.name,
          argsHash,
          expiresAtMs
        });

        const retryPending: {
          actionId: string;
          toolName: string;
          risk: 'write' | 'destructive';
          argsPreview: string;
          argsHash: string;
          serverSignature: string;
          warningText: string;
          expiresAtMs: number;
        } = {
          actionId,
          toolName: toolDef.name,
          risk: toolDef.risk === 'destructive' ? 'destructive' : 'write',
          argsPreview,
          argsHash,
          serverSignature,
          warningText:
            toolDef.risk === 'destructive'
              ? 'Destructive / live external action: This action cannot be undone once executed.'
              : 'Review the exact arguments below. Server-enforced SHA-256 verification expires in 10 minutes.',
          expiresAtMs
        };
        await persistIssuedPendingAction({
          uid,
          chatId: parsed.data.chatId || 'chat_retry',
          pendingAction: retryPending
        });
        await persistAuditEntries(uid, parsed.data.chatId || 'chat_retry', [
          {
            toolName: toolDef.name,
            risk: toolDef.risk,
            summary: `Re-queued confirmation for ${toolDef.name}: ${toolDef.summarizeArgs(validated.data)}`,
            status: 'paused_for_confirm',
            durationMs: 0
          }
        ]);

        res.json({
          ok: true,
          status: 'paused_for_confirm',
          toolName: toolDef.name,
          risk: toolDef.risk,
          durationMs: 0,
          argsJson: argsPreview,
          reply: `Re-prepared **${toolDef.name}** with original arguments. Please review and approve the new confirmation card below.`,
          pendingAction: {
            actionId,
            toolName: toolDef.name,
            risk: toolDef.risk,
            argsPreview,
            argsHash,
            serverSignature,
            warningText:
              toolDef.risk === 'destructive'
                ? 'Destructive / live external action: This action cannot be undone once executed.'
                : 'Review the exact arguments below. Server-enforced SHA-256 verification expires in 10 minutes.',
            expiresAtMs
          },
          auditEntry: {
            logId: `log_${crypto.randomBytes(8).toString('hex')}`,
            toolName: toolDef.name,
            risk: toolDef.risk,
            summary: `Re-queued confirmation for ${toolDef.name}: ${toolDef.summarizeArgs(validated.data)}`,
            status: 'paused_for_confirm',
            durationMs: 0
          }
        });
        return;
      }

      const authHeader = req.headers.authorization;
      const googleAccessToken =
        typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : null;

      const start = Date.now();
      const execResult = await toolDef.execute(validated.data, {
        uid,
        googleAccessToken,
        connectorTokens: await loadConnectorTokens(uid),
        connectedProviders: [toolDef.connector]
      });
      const durationMs = Date.now() - start;

      if (!execResult.ok) {
        sendCustomError(
          req,
          res,
          new AppError({
            code: 'TOOL_EXECUTION_FAILED',
            statusCode: 502,
            title: `Tool Retry Failed (${toolDef.name})`,
            message: execResult.error || `Tool ${toolDef.name} retry failed.`,
            hint: 'Check that the required connector is enabled in Connectors and try again.'
          }),
          {
            status: 'error',
            toolName: toolDef.name,
            risk: toolDef.risk,
            durationMs,
            argsJson: canonicalizeArgs(validated.data),
            auditEntry: {
              logId: `log_${crypto.randomBytes(8).toString('hex')}`,
              toolName: toolDef.name,
              risk: toolDef.risk,
              summary: redactSensitiveData(execResult.auditSummary),
              status: 'error',
              durationMs
            }
          }
        );
        return;
      }

      res.json({
        ok: true,
        status: 'success',
        toolName: toolDef.name,
        risk: toolDef.risk,
        durationMs,
        argsJson: canonicalizeArgs(validated.data),
        data: execResult.data,
        reply: `Retried **${toolDef.name}**: ${redactSensitiveData(execResult.auditSummary)}`,
        auditEntry: {
          logId: `log_${crypto.randomBytes(8).toString('hex')}`,
          toolName: toolDef.name,
          risk: toolDef.risk,
          summary: redactSensitiveData(execResult.auditSummary),
          status: 'success',
          durationMs
        }
      });
    } catch (err) {
      sendCustomError(req, res, err);
    }
  });

  app.get('/api/connections/tokens', async (req, res) => {
    const uid = typeof req.query.uid === 'string' ? req.query.uid.trim() : '';
    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      expectedUid: uid,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid) {
      sendCustomError(req, res, createAuthError(verified.reason || 'Authentication required.', 'AUTH_REQUIRED'));
      return;
    }
    res.json({ ok: true, tokens: await listConnectorTokenStatus(verified.uid) });
  });

  app.post('/api/connections/tokens', async (req, res) => {
    const uid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
    const provider = typeof req.body?.provider === 'string' ? req.body.provider.trim() : '';
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!uid || !isTokenConnectorId(provider) || token.length < 8 || token.length > 4096) {
      sendCustomError(req, res, createValidationError('A valid provider and token are required.'));
      return;
    }
    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      expectedUid: uid,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid) {
      sendCustomError(req, res, createAuthError(verified.reason || 'Authentication required.', 'AUTH_REQUIRED'));
      return;
    }
    await saveConnectorToken(verified.uid, provider, token);
    res.json({ ok: true, tokens: await listConnectorTokenStatus(verified.uid) });
  });

  app.post('/api/connections/tokens/delete', async (req, res) => {
    const uid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
    const provider = typeof req.body?.provider === 'string' ? req.body.provider.trim() : '';
    if (!uid || !isTokenConnectorId(provider)) {
      sendCustomError(req, res, createValidationError('A valid provider is required.'));
      return;
    }
    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      expectedUid: uid,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid) {
      sendCustomError(req, res, createAuthError(verified.reason || 'Authentication required.', 'AUTH_REQUIRED'));
      return;
    }
    await deleteConnectorToken(verified.uid, provider);
    res.json({ ok: true, tokens: await listConnectorTokenStatus(verified.uid) });
  });

  app.post('/api/connections/encrypt-token', async (req, res) => {
    const parsed = EncryptDemoSchema.safeParse(req.body);
    if (!parsed.success) {
      sendCustomError(
        req,
        res,
        createValidationError(
          'Invalid token encryption payload. Token must be between 5 and 4,096 characters.'
        )
      );
      return;
    }

    if (!enforceRateLimitBucket(req, res, 'vault', parsed.data.uid)) {
      return;
    }

    const verified = await verifyFirebaseIdTokenHeader({
      idTokenHeader: getIdTokenHeader(req),
      cookieHeader: req.headers.cookie,
      expectedUid: parsed.data.uid,
      requestContext: buildRequestSecurityContext(req)
    });
    if (!verified.valid || !verified.uid || verified.uid !== parsed.data.uid) {
      sendCustomError(
        req,
        res,
        createAuthError(verified.reason || 'Unauthorized token encryption request.')
      );
      return;
    }

    const encrypted = encryptToken(parsed.data.token);
    const decryptedCheck = decryptToken(encrypted);

    res.json({
      ok: true,
      provider: parsed.data.provider,
      algorithm: 'AES-256-GCM',
      encryptedPayload: {
        ciphertextPreview: `${encrypted.ciphertext.slice(0, 24)}...`,
        iv: encrypted.iv,
        authTag: encrypted.authTag,
        keyVersion: encrypted.keyVersion
      },
      verifiedRoundtrip: decryptedCheck === parsed.data.token
    });
  });

  app.all('/api/*splat', (req, res) => {
    sendCustomError(
      req,
      res,
      createNotFoundError(
        `API endpoint ${req.method} ${req.originalUrl || req.path} does not exist.`,
        'ENDPOINT_NOT_FOUND',
        'Verify the API endpoint path and HTTP method.'
      )
    );
  });

  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    sendCustomError(req, res, err);
  });

async function startServer() {
  const existingEncryptionKey = process.env.TOKEN_ENCRYPTION_KEY?.trim();
  if (!existingEncryptionKey || existingEncryptionKey.length < 32) {
    process.env.TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
    console.warn(
      '[Pryzmium Security] TOKEN_ENCRYPTION_KEY was not set; generated an ephemeral 256-bit key for this server process.'
    );
  }
  assertCryptoConfiguration();
  void warmOrchestratorClassifier();
  void getLiveMergedModelCatalog().catch(() => {});
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static('dist'));
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Pryzmium Server running on http://localhost:${PORT}`);
  });

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.warn(`Port ${PORT} is already in use.`);
      return;
    }
    console.error('Server startup error:', err);
  });
}

const invokedDirectly = process.argv.some(
  (arg) => arg.endsWith('server.ts') || arg.endsWith('server.js')
);
if (invokedDirectly && !process.env.VERCEL) {
  startServer();
}

export default app;
