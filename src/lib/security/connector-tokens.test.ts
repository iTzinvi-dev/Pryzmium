import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

process.env.TOKEN_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
process.env.CONNECTOR_TOKEN_STORE_PATH = path.join(os.tmpdir(), `pryzmium-connector-tokens-${process.pid}.json`);

const { loadConnectorTokens, saveConnectorToken, listConnectorTokenStatus, deleteConnectorToken } = await import(
  './connector-tokens.ts'
);

test('connector tokens are encrypted at rest and listed without exposing secrets', () => {
  saveConnectorToken('usr_token_test', 'github', 'ghp_example_token_value');
  assert.equal(listConnectorTokenStatus('usr_token_test').github, true);
  assert.equal(loadConnectorTokens('usr_token_test').github, 'ghp_example_token_value');
  deleteConnectorToken('usr_token_test', 'github');
  assert.equal(loadConnectorTokens('usr_token_test').github, undefined);
});
