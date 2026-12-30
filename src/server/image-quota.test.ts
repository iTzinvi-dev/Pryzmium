import assert from 'node:assert/strict';
import test from 'node:test';
import { resetDurableStoreForTest } from './durable-store.ts';
import {
  IMAGE_GEN_COOLDOWN_MS,
  refundImageGenerationSlot,
  reserveImageGenerationSlot,
  resetImageQuotaForTest
} from './image-quota.ts';

function resetQuotaEnv(): void {
  resetDurableStoreForTest();
  resetImageQuotaForTest();
  delete process.env.IMAGE_GEN_DAILY_LIMIT_PER_USER;
  delete process.env.IMAGE_GEN_GLOBAL_DAILY_LIMIT;
  delete process.env.OPERATOR_UID;
}

test('per-user cooldown blocks a second image within 15 seconds', async () => {
  resetQuotaEnv();
  const first = await reserveImageGenerationSlot({ uid: 'usr_cool', nowMs: 1_000 });
  assert.equal(first.ok, true);
  const second = await reserveImageGenerationSlot({ uid: 'usr_cool', nowMs: 1_000 + IMAGE_GEN_COOLDOWN_MS - 1 });
  assert.equal(second.ok, false);
  if (!second.ok) {
    assert.equal(second.code, 'cooldown');
    assert.equal(second.message, 'Please wait 15 seconds before generating another image.');
  }
  const later = await reserveImageGenerationSlot({ uid: 'usr_cool', nowMs: 1_000 + IMAGE_GEN_COOLDOWN_MS });
  assert.equal(later.ok, true);
});

test('per-user daily cap stops at 5 images and exempts OPERATOR_UID', async () => {
  resetQuotaEnv();
  process.env.IMAGE_GEN_DAILY_LIMIT_PER_USER = '5';
  process.env.OPERATOR_UID = 'usr_operator';
  const dayStart = Date.parse('2026-12-28T00:00:00.000Z');

  for (let index = 0; index < 5; index += 1) {
    const reserved = await reserveImageGenerationSlot({
      uid: 'usr_daily',
      nowMs: dayStart + index * IMAGE_GEN_COOLDOWN_MS
    });
    assert.equal(reserved.ok, true);
  }
  const blocked = await reserveImageGenerationSlot({
    uid: 'usr_daily',
    nowMs: dayStart + 5 * IMAGE_GEN_COOLDOWN_MS
  });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.message, 'Daily image generation limit reached (5/5). Resets at 00:00 UTC.');
  }

  for (let index = 0; index < 6; index += 1) {
    const reserved = await reserveImageGenerationSlot({
      uid: 'usr_operator',
      nowMs: dayStart + index * IMAGE_GEN_COOLDOWN_MS
    });
    assert.equal(reserved.ok, true);
  }
});

test('global daily cap stops all users at the configured limit', async () => {
  resetQuotaEnv();
  process.env.IMAGE_GEN_GLOBAL_DAILY_LIMIT = '2';
  const dayStart = Date.parse('2026-12-28T00:00:00.000Z');
  assert.equal((await reserveImageGenerationSlot({ uid: 'usr_a', nowMs: dayStart })).ok, true);
  assert.equal((await reserveImageGenerationSlot({ uid: 'usr_b', nowMs: dayStart })).ok, true);
  const blocked = await reserveImageGenerationSlot({ uid: 'usr_c', nowMs: dayStart });
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.equal(blocked.message, 'Global daily image generation limit reached (2/2). Resets at 00:00 UTC.');
  }
});

test('failed generation refunds the reserved daily and cooldown slot', async () => {
  resetQuotaEnv();
  process.env.IMAGE_GEN_DAILY_LIMIT_PER_USER = '1';
  const reserved = await reserveImageGenerationSlot({ uid: 'usr_refund', nowMs: 5_000 });
  assert.equal(reserved.ok, true);
  if (!reserved.ok) return;
  await refundImageGenerationSlot({
    uid: 'usr_refund',
    reservationId: reserved.reservation.reservationId
  });
  const retry = await reserveImageGenerationSlot({ uid: 'usr_refund', nowMs: 5_100 });
  assert.equal(retry.ok, true);
});

test('refund restores lastGeneratedAtMs so a failed attempt does not start the cooldown', async () => {
  resetQuotaEnv();
  const first = await reserveImageGenerationSlot({ uid: 'usr_refund_clock', nowMs: 8_000 });
  assert.equal(first.ok, true);
  if (!first.ok) return;
  const blocked = await reserveImageGenerationSlot({ uid: 'usr_refund_clock', nowMs: 8_500 });
  assert.equal(blocked.ok, false);
  await refundImageGenerationSlot({
    uid: 'usr_refund_clock',
    reservationId: first.reservation.reservationId
  });
  const retry = await reserveImageGenerationSlot({ uid: 'usr_refund_clock', nowMs: 8_600 });
  assert.equal(retry.ok, true);
});
