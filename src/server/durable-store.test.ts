import assert from 'node:assert/strict';
import test from 'node:test';
import {
  consumePendingActionAndNonce,
  getPendingAction,
  resetDurableStoreForTest,
  savePendingAction
} from './durable-store.ts';

test('local fallback stores and atomically consumes pending actions', async () => {
  resetDurableStoreForTest();
  await savePendingAction({
    actionId: 'act_test_1',
    uid: 'usr_test',
    chatId: 'chat_test',
    toolName: 'gmail_send',
    risk: 'write',
    argsPreview: '{"to":"a@b.c"}',
    argsHash: 'a'.repeat(64),
    serverSignature: 'b'.repeat(64),
    warningText: 'Review',
    status: 'pending',
    expiresAtMs: Date.now() + 60_000
  });

  const stored = await getPendingAction('usr_test', 'act_test_1');
  assert.equal(stored?.status, 'pending');

  const first = await consumePendingActionAndNonce({
    uid: 'usr_test',
    actionId: 'act_test_1',
    signature: 'b'.repeat(64),
    nextStatus: 'executed',
    expiresAtMs: Date.now() + 60_000
  });
  assert.equal(first, 'ok');

  const replay = await consumePendingActionAndNonce({
    uid: 'usr_test',
    actionId: 'act_test_1',
    signature: 'b'.repeat(64),
    nextStatus: 'executed',
    expiresAtMs: Date.now() + 60_000
  });
  assert.equal(replay, 'replay');
});
