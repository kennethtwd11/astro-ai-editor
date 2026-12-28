import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOpaqueToken, hashPassword, hashToken, verifyPassword } from '../src/lib/server/auth.ts';

test('password hashes verify only the original password', async () => {
  const hash = await hashPassword('A-strong-test-password-2026');
  assert.match(hash, /^scrypt\$/);
  assert.equal(await verifyPassword('A-strong-test-password-2026', hash), true);
  assert.equal(await verifyPassword('a-different-password', hash), false);
});

test('password creation enforces the minimum length', async () => {
  await assert.rejects(() => hashPassword('short'));
});

test('opaque login tokens are random and stored as one-way hashes', () => {
  const token = createOpaqueToken();
  assert.equal(token.length, 43);
  assert.equal(hashToken(token).length, 64);
  assert.equal(hashToken(token), hashToken(token));
  assert.notEqual(hashToken(token), hashToken(createOpaqueToken()));
});
