import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const testRoot = mkdtempSync(join(tmpdir(), 'astro-ai-editor-test-'));
process.env.DATABASE_PATH = join(testRoot, 'settings.sqlite');

const { getSettings, updateSettings } = await import('../src/lib/server/settings.ts');
const db = (await import('../src/lib/server/db.ts')).default;

after(() => {
  db.close();
  rmSync(testRoot, { recursive: true, force: true });
});

test('returns safe defaults when no settings have been saved', () => {
  const settings = getSettings();
  assert.equal(settings['general.app_name'], 'Astro AI Editor');
  assert.equal(settings['security.session_ttl_hours'], 24);
  assert.equal(settings['projects.max_projects_per_user'], 10);
  assert.equal(settings['ai.provider'], 'openrouter');
  assert.equal(settings['ai.base_url'], '');
});

test('saves allowed settings and records an audit entry', () => {
  const settings = updateSettings({
    'general.app_name': 'Customer Web Studio',
    'security.ip_rate_limit': 35,
    'ai.base_url': 'https://openrouter.ai/api/v1'
  }, 'admin-test-id');

  assert.equal(settings['general.app_name'], 'Customer Web Studio');
  assert.equal(settings['security.ip_rate_limit'], 35);
  assert.equal(settings['ai.base_url'], 'https://openrouter.ai/api/v1');

  const audit = db.prepare('SELECT setting_key, previous_value, new_value, updated_by FROM settings_audit ORDER BY setting_key').all() as
    { setting_key: string; previous_value: string | null; new_value: string; updated_by: string }[];
  assert.equal(audit.length, 2);
  assert.ok(audit.every((row) => row.updated_by === 'admin-test-id'));
});

test('rejects out-of-range numeric values without partially saving', () => {
  assert.throws(() => updateSettings({
    'security.session_ttl_hours': 999,
    'general.app_name': 'Should not save'
  }, 'admin-test-id'));
  assert.equal(getSettings()['general.app_name'], 'Customer Web Studio');
  assert.equal(getSettings()['security.session_ttl_hours'], 24);
});

test('rejects unknown settings and unsupported AI providers', () => {
  assert.throws(() => updateSettings({ 'security.disable_all': true }, 'admin-test-id'));
  assert.throws(() => updateSettings({ 'ai.provider': 'unsupported-provider' }, 'admin-test-id'));
  assert.throws(() => updateSettings({ 'ai.base_url': 'http://remote.example.com/v1' }, 'admin-test-id'));
  assert.throws(() => updateSettings({ 'ai.base_url': 'https://user:pass@example.com/v1' }, 'admin-test-id'));
});
