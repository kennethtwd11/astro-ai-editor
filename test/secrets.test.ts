import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const testRoot = mkdtempSync(join(tmpdir(), 'astro-ai-secrets-test-'));
process.env.DATABASE_PATH = join(testRoot, 'secrets.sqlite');
process.env.SESSION_SECRET = 'test-session-secret-that-is-long-enough-for-encryption';

const db = (await import('../src/lib/server/db.ts')).default;
const { deleteSecret, getSecret, hasStoredSecret, setSecret } = await import('../src/lib/server/secrets.ts');

after(() => {
  db.close();
  rmSync(testRoot, { recursive: true, force: true });
});

test('encrypts provider credentials at rest and supports replacement and deletion', () => {
  assert.equal(hasStoredSecret('ai.api_key'), false);
  setSecret('ai.api_key', 'sk-test-provider-secret', 'admin-test-id');
  assert.equal(hasStoredSecret('ai.api_key'), true);
  assert.equal(getSecret('ai.api_key'), 'sk-test-provider-secret');

  const stored = db.prepare('SELECT encrypted_value, iv, auth_tag FROM app_secrets WHERE secret_key = ?')
    .get('ai.api_key') as { encrypted_value: string; iv: string; auth_tag: string };
  assert.notEqual(stored.encrypted_value, 'sk-test-provider-secret');
  assert.ok(stored.iv);
  assert.ok(stored.auth_tag);

  setSecret('ai.api_key', 'sk-replaced-secret', 'admin-test-id');
  assert.equal(getSecret('ai.api_key'), 'sk-replaced-secret');
  deleteSecret('ai.api_key');
  assert.equal(getSecret('ai.api_key'), null);
  assert.equal(hasStoredSecret('ai.api_key'), false);
});

test('refuses to encrypt credentials without a strong session secret', () => {
  process.env.SESSION_SECRET = 'too-short';
  assert.throws(() => setSecret('ai.api_key', 'sk-test-provider-secret', 'admin-test-id'));
});
