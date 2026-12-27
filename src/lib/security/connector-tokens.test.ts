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

test('operator env connector tokens are not shared with arbitrary users', () => {
  const previousPat = process.env.GITHUB_PAT;
  const previousOperator = process.env.OPERATOR_UID;
  const previousDev = process.env.PRYZMIUM_ALLOW_DEV_CONNECTOR_TOKENS;
  const previousNodeEnv = process.env.NODE_ENV;
  process.env.GITHUB_PAT = 'ghp_operator_shared_token';
  delete process.env.OPERATOR_UID;
  delete process.env.PRYZMIUM_ALLOW_DEV_CONNECTOR_TOKENS;
  process.env.NODE_ENV = 'production';

  try {
    assert.equal(listConnectorTokenStatus('usr_other_user').github, false);
    assert.equal(loadConnectorTokens('usr_other_user').github, undefined);

    process.env.OPERATOR_UID = 'usr_operator';
    assert.equal(listConnectorTokenStatus('usr_operator').github, true);
    assert.equal(loadConnectorTokens('usr_operator').github, 'ghp_operator_shared_token');
    assert.equal(loadConnectorTokens('usr_other_user').github, undefined);
  } finally {
    if (previousPat === undefined) delete process.env.GITHUB_PAT;
    else process.env.GITHUB_PAT = previousPat;
    if (previousOperator === undefined) delete process.env.OPERATOR_UID;
    else process.env.OPERATOR_UID = previousOperator;
    if (previousDev === undefined) delete process.env.PRYZMIUM_ALLOW_DEV_CONNECTOR_TOKENS;
    else process.env.PRYZMIUM_ALLOW_DEV_CONNECTOR_TOKENS = previousDev;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});
