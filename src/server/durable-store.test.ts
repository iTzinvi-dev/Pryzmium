import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import {
  consumePendingActionAndNonce,
  getPendingAction,
  parseFirebaseServiceAccountJson,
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

test('service account JSON parses escaped, wrapped, and multiline private keys', () => {
  const escaped = JSON.stringify({
    project_id: 'pryzmium-test',
    client_email: 'admin@pryzmium-test.iam.gserviceaccount.com',
    private_key: '-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----'
  });
  const parsed = parseFirebaseServiceAccountJson(escaped);
  assert.equal(parsed?.projectId, 'pryzmium-test');
  assert.match(parsed?.privateKey || '', /\nABC\n/);

  const wrapped = parseFirebaseServiceAccountJson(JSON.stringify(escaped));
  assert.equal(wrapped?.clientEmail, 'admin@pryzmium-test.iam.gserviceaccount.com');

  const multiline = `{
    "project_id": "pryzmium-test",
    "client_email": "admin@pryzmium-test.iam.gserviceaccount.com",
    "private_key": "-----BEGIN PRIVATE KEY-----
ABC
-----END PRIVATE KEY-----"
  }`;
  const fromMultiline = parseFirebaseServiceAccountJson(multiline);
  assert.equal(fromMultiline?.projectId, 'pryzmium-test');
  assert.match(fromMultiline?.privateKey || '', /ABC/);
});

test('firebase-admin loads when CommonJS require of ESM is disabled', () => {
  const result = spawnSync(
    process.execPath,
    ['--no-experimental-require-module', '-e', "require('firebase-admin/app'); require('firebase-admin/auth');"],
    { encoding: 'utf8' }
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
});
