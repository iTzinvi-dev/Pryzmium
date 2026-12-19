import assert from 'node:assert/strict';
import test from 'node:test';
import { isBlockedPublicPath } from './static-guard.ts';

test('static guard blocks auth stores, env files, and path traversal', () => {
  assert.equal(isBlockedPublicPath('/.data/auth-accounts.json'), true);
  assert.equal(isBlockedPublicPath('/.data/coding-workspaces/abc/src/sum.js'), true);
  assert.equal(isBlockedPublicPath('/.env'), true);
  assert.equal(isBlockedPublicPath('/.env.local'), true);
  assert.equal(isBlockedPublicPath('/server.ts'), true);
  assert.equal(isBlockedPublicPath('/../.data/auth-accounts.json'), true);
  assert.equal(isBlockedPublicPath('/src/main.tsx'), false);
  assert.equal(isBlockedPublicPath('/api/health'), false);
});
