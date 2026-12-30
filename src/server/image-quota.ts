import { getDurableDb } from './durable-store.ts';

export const IMAGE_GEN_COOLDOWN_MS = 15_000;
export const DEFAULT_IMAGE_GEN_DAILY_LIMIT_PER_USER = 5;
export const DEFAULT_IMAGE_GEN_GLOBAL_DAILY_LIMIT = 50;

export type ImageGenLimitCode = 'cooldown' | 'daily' | 'global';

export class ImageGenLimitError extends Error {
  readonly code: ImageGenLimitCode;

  constructor(code: ImageGenLimitCode, message: string) {
    super(message);
    this.name = 'ImageGenLimitError';
    this.code = code;
  }
}

export interface ImageGenReservation {
  reservationId: string;
  uid: string;
  utcDate: string;
  previousLastReservedAtMs: number;
  previousLastGeneratedAtMs: number;
  countedUserDaily: boolean;
}

interface UserQuotaRecord {
  lastReservedAtMs: number;
  lastGeneratedAtMs?: number;
  dailyDate: string;
  dailyCount: number;
}

interface ReservationRecord extends ImageGenReservation {
  refunded: boolean;
  createdAtMs: number;
}

const memoryUsers = new Map<string, UserQuotaRecord>();
const memoryDays = new Map<string, number>();
const memoryReservations = new Map<string, ReservationRecord>();
let memoryLock: Promise<void> = Promise.resolve();

function withMemoryLock<T>(fn: () => T): Promise<T> {
  const run = memoryLock.then(fn, fn);
  memoryLock = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function readPositiveInt(name: string, fallback: number): number {
  const parsed = Number((process.env[name] || '').trim());
  if (!Number.isFinite(parsed) || parsed < 1) return fallback;
  return Math.floor(parsed);
}

export function imageGenDailyLimitPerUser(): number {
  return readPositiveInt('IMAGE_GEN_DAILY_LIMIT_PER_USER', DEFAULT_IMAGE_GEN_DAILY_LIMIT_PER_USER);
}

export function imageGenGlobalDailyLimit(): number {
  return readPositiveInt('IMAGE_GEN_GLOBAL_DAILY_LIMIT', DEFAULT_IMAGE_GEN_GLOBAL_DAILY_LIMIT);
}

export function utcDateKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function isOperatorUid(uid: string): boolean {
  const operatorUid = (process.env.OPERATOR_UID || '').trim();
  return Boolean(operatorUid) && operatorUid === uid;
}

export function isImageGenLimitError(error: unknown): error is ImageGenLimitError {
  return error instanceof ImageGenLimitError;
}

export function isImageGenLimitMessage(message: string | undefined): boolean {
  if (!message) return false;
  return (
    message.includes('Please wait 15 seconds before generating another image.') ||
    message.includes('Daily image generation limit reached') ||
    message.includes('Global daily image generation limit reached')
  );
}

function cooldownMessage(): string {
  return 'Please wait 15 seconds before generating another image.';
}

function dailyMessage(limit: number): string {
  return `Daily image generation limit reached (${limit}/${limit}). Resets at 00:00 UTC.`;
}

function globalMessage(limit: number): string {
  return `Global daily image generation limit reached (${limit}/${limit}). Resets at 00:00 UTC.`;
}

function evaluateReservation(params: {
  uid: string;
  nowMs: number;
  user: UserQuotaRecord | null;
  globalCount: number;
  skipCooldown?: boolean;
}): { ok: true; nextUser: UserQuotaRecord; nextGlobal: number; countedUserDaily: boolean } | { ok: false; code: ImageGenLimitCode; message: string } {
  const utcDate = utcDateKey(params.nowMs);
  const userDailyLimit = imageGenDailyLimitPerUser();
  const globalLimit = imageGenGlobalDailyLimit();
  const lastGeneratedAtMs = params.user?.lastGeneratedAtMs || params.user?.lastReservedAtMs || 0;
  if (!params.skipCooldown && lastGeneratedAtMs > 0 && params.nowMs - lastGeneratedAtMs < IMAGE_GEN_COOLDOWN_MS) {
    return { ok: false, code: 'cooldown', message: cooldownMessage() };
  }

  const countedUserDaily = !isOperatorUid(params.uid);
  const currentUserCount =
    params.user && params.user.dailyDate === utcDate ? params.user.dailyCount : 0;
  if (countedUserDaily && currentUserCount >= userDailyLimit) {
    return { ok: false, code: 'daily', message: dailyMessage(userDailyLimit) };
  }
  if (params.globalCount >= globalLimit) {
    return { ok: false, code: 'global', message: globalMessage(globalLimit) };
  }

  return {
    ok: true,
    countedUserDaily,
    nextGlobal: params.globalCount + 1,
    nextUser: {
      lastReservedAtMs: params.nowMs,
      lastGeneratedAtMs: params.nowMs,
      dailyDate: utcDate,
      dailyCount: countedUserDaily ? currentUserCount + 1 : currentUserCount
    }
  };
}

function newReservationId(): string {
  return `imgres_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function reserveImageGenerationSlot(params: {
  uid: string;
  nowMs?: number;
  skipCooldown?: boolean;
}): Promise<{ ok: true; reservation: ImageGenReservation } | { ok: false; code: ImageGenLimitCode; message: string }> {
  const uid = params.uid.trim();
  if (!uid) {
    throw new Error('Image generation requires a signed-in user.');
  }
  const nowMs = params.nowMs ?? Date.now();
  const utcDate = utcDateKey(nowMs);
  const db = getDurableDb();

  if (!db) {
    return withMemoryLock(() => {
      const user = memoryUsers.get(uid) || null;
      const globalCount = memoryDays.get(utcDate) || 0;
      const evaluated = evaluateReservation({ uid, nowMs, user, globalCount, skipCooldown: params.skipCooldown });
      if (!evaluated.ok) return evaluated;
      const reservation: ReservationRecord = {
        reservationId: newReservationId(),
        uid,
        utcDate,
        previousLastReservedAtMs: user?.lastReservedAtMs || 0,
        previousLastGeneratedAtMs: user?.lastGeneratedAtMs || user?.lastReservedAtMs || 0,
        countedUserDaily: evaluated.countedUserDaily,
        refunded: false,
        createdAtMs: nowMs
      };
      memoryUsers.set(uid, evaluated.nextUser);
      memoryDays.set(utcDate, evaluated.nextGlobal);
      memoryReservations.set(reservation.reservationId, reservation);
      return { ok: true as const, reservation };
    });
  }

  const userRef = db.collection('serverState').doc('imageGen').collection('users').doc(uid);
  const dayRef = db.collection('serverState').doc('imageGen').collection('days').doc(utcDate);
  const reservationId = newReservationId();
  const reservationRef = db.collection('serverState').doc('imageGen').collection('reservations').doc(reservationId);

  return db.runTransaction(async (tx) => {
    const [userSnap, daySnap] = await Promise.all([tx.get(userRef), tx.get(dayRef)]);
    const user = userSnap.exists ? (userSnap.data() as UserQuotaRecord) : null;
    const globalCount = daySnap.exists ? Number((daySnap.data() as { count?: number }).count || 0) : 0;
    const evaluated = evaluateReservation({ uid, nowMs, user, globalCount, skipCooldown: params.skipCooldown });
    if (!evaluated.ok) return evaluated;

    const reservation: ReservationRecord = {
      reservationId,
      uid,
      utcDate,
      previousLastReservedAtMs: user?.lastReservedAtMs || 0,
      previousLastGeneratedAtMs: user?.lastGeneratedAtMs || user?.lastReservedAtMs || 0,
      countedUserDaily: evaluated.countedUserDaily,
      refunded: false,
      createdAtMs: nowMs
    };
    tx.set(userRef, evaluated.nextUser);
    tx.set(dayRef, { count: evaluated.nextGlobal, utcDate });
    tx.set(reservationRef, reservation);
    return { ok: true as const, reservation };
  });
}

export async function refundImageGenerationSlot(params: {
  uid: string;
  reservationId: string;
}): Promise<void> {
  const uid = params.uid.trim();
  const reservationId = params.reservationId.trim();
  if (!uid || !reservationId) return;
  const db = getDurableDb();

  if (!db) {
    await withMemoryLock(() => {
      const reservation = memoryReservations.get(reservationId);
      if (!reservation || reservation.refunded || reservation.uid !== uid) return;
      const user = memoryUsers.get(uid);
      if (user) {
        memoryUsers.set(uid, {
          lastReservedAtMs: reservation.previousLastReservedAtMs,
          lastGeneratedAtMs: reservation.previousLastGeneratedAtMs || reservation.previousLastReservedAtMs,
          dailyDate: user.dailyDate,
          dailyCount:
            reservation.countedUserDaily && user.dailyDate === reservation.utcDate
              ? Math.max(0, user.dailyCount - 1)
              : user.dailyCount
        });
      }
      memoryDays.set(reservation.utcDate, Math.max(0, (memoryDays.get(reservation.utcDate) || 0) - 1));
      memoryReservations.set(reservationId, { ...reservation, refunded: true });
    });
    return;
  }

  const reservationRef = db.collection('serverState').doc('imageGen').collection('reservations').doc(reservationId);
  await db.runTransaction(async (tx) => {
    const reservationSnap = await tx.get(reservationRef);
    if (!reservationSnap.exists) return;
    const reservation = reservationSnap.data() as ReservationRecord;
    if (reservation.refunded || reservation.uid !== uid) return;

    const userRef = db.collection('serverState').doc('imageGen').collection('users').doc(uid);
    const dayRef = db.collection('serverState').doc('imageGen').collection('days').doc(reservation.utcDate);
    const [userSnap, daySnap] = await Promise.all([tx.get(userRef), tx.get(dayRef)]);
    const user = userSnap.exists ? (userSnap.data() as UserQuotaRecord) : null;
    const globalCount = daySnap.exists ? Number((daySnap.data() as { count?: number }).count || 0) : 0;

    if (user) {
      tx.set(userRef, {
        lastReservedAtMs: reservation.previousLastReservedAtMs,
        lastGeneratedAtMs: reservation.previousLastGeneratedAtMs || reservation.previousLastReservedAtMs,
        dailyDate: user.dailyDate,
        dailyCount:
          reservation.countedUserDaily && user.dailyDate === reservation.utcDate
            ? Math.max(0, user.dailyCount - 1)
            : user.dailyCount
      });
    }
    tx.set(dayRef, { count: Math.max(0, globalCount - 1), utcDate: reservation.utcDate });
    tx.set(reservationRef, { ...reservation, refunded: true });
  });
}

export function resetImageQuotaForTest(): void {
  memoryUsers.clear();
  memoryDays.clear();
  memoryReservations.clear();
  memoryLock = Promise.resolve();
}
