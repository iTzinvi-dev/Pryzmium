import assert from 'node:assert/strict';
import test from 'node:test';
import { isBlockedHostname, isBlockedIpAddress, resolvePublicHttpsTarget } from './ssrf.ts';

test('blocks loopback, link-local, mapped IPv6, and metadata hostnames', () => {
  assert.equal(isBlockedIpAddress('127.0.0.1'), true);
  assert.equal(isBlockedIpAddress('10.1.2.3'), true);
  assert.equal(isBlockedIpAddress('169.254.169.254'), true);
  assert.equal(isBlockedIpAddress('100.100.100.200'), true);
  assert.equal(isBlockedIpAddress('8.8.8.8'), false);
  assert.equal(isBlockedIpAddress('::1'), true);
  assert.equal(isBlockedIpAddress('::ffff:169.254.169.254'), true);
  assert.equal(isBlockedIpAddress('::ffff:a9fe:a9fe'), true);
  assert.equal(isBlockedIpAddress('::ffff:7f00:1'), true);
  assert.equal(isBlockedIpAddress('fd00::1'), true);
  assert.equal(isBlockedIpAddress('fe80::1'), true);
  assert.equal(isBlockedHostname('metadata.google.internal.'), true);
  assert.equal(isBlockedHostname('metadata.google.internal'), true);
  assert.equal(isBlockedHostname('[::1]'), true);
  assert.equal(isBlockedHostname('example.com'), false);
});

test('rejects non-https and private literal targets before connect', async () => {
  await assert.rejects(() => resolvePublicHttpsTarget('http://example.com/'), /HTTPS/);
  await assert.rejects(() => resolvePublicHttpsTarget('https://127.0.0.1/'), /Blocked/);
  await assert.rejects(
    () => resolvePublicHttpsTarget('https://[::ffff:169.254.169.254]/'),
    /Blocked/
  );
  await assert.rejects(
    () => resolvePublicHttpsTarget('https://metadata.google.internal./'),
    /Blocked/
  );
  await assert.rejects(() => resolvePublicHttpsTarget('https://user:pass@example.com/'), /credential/);
});
