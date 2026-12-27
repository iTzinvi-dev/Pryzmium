import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateConfirmConnectorEnablement, isHitlConfirmableRisk } from './index.ts';

test('confirm policy only allows write and destructive tools', () => {
  assert.equal(isHitlConfirmableRisk('read'), false);
  assert.equal(isHitlConfirmableRisk('write'), true);
  assert.equal(isHitlConfirmableRisk('destructive'), true);
});

test('confirm policy requires connector enablement and credentials', () => {
  assert.equal(
    evaluateConfirmConnectorEnablement({
      connector: 'gmail',
      connectedProviders: ['gmail'],
      googleAccessToken: null
    }).ok,
    false
  );
  assert.equal(
    evaluateConfirmConnectorEnablement({
      connector: 'gmail',
      connectedProviders: ['calendar'],
      googleAccessToken: 'ya29.example'
    }).ok,
    false
  );
  assert.equal(
    evaluateConfirmConnectorEnablement({
      connector: 'gmail',
      connectedProviders: ['gmail'],
      googleAccessToken: 'ya29.example'
    }).ok,
    true
  );
  assert.equal(
    evaluateConfirmConnectorEnablement({
      connector: 'github',
      connectedProviders: ['github'],
      connectorTokens: {}
    }).ok,
    false
  );
  assert.equal(
    evaluateConfirmConnectorEnablement({
      connector: 'notes',
      connectedProviders: ['notes']
    }).ok,
    true
  );
});
