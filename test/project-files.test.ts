import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'astro-project-files-'));
process.env.DRAFTS_ROOT = root;
const workspace = join(root, 'customer-a', 'project-a');
mkdirSync(join(workspace, 'src', 'pages'), { recursive: true });
mkdirSync(join(workspace, 'src', 'styles'), { recursive: true });
writeFileSync(join(workspace, 'src', 'pages', 'index.astro'), '<h1>Starter</h1>');
writeFileSync(join(workspace, 'src', 'styles', 'global.css'), 'body { margin: 0; }');

const {
  resolveWorkspace,
  resolveEditablePath,
  readEditableProjectFiles,
  writeApprovedProjectFile
} = await import('../src/lib/server/project-files.ts');

after(() => rmSync(root, { recursive: true, force: true }));

test('allows only the two designated editable project files', () => {
  assert.equal(resolveWorkspace(workspace), resolve(workspace));
  assert.equal(resolveEditablePath(workspace, 'src/pages/index.astro'), join(workspace, 'src', 'pages', 'index.astro'));
  assert.throws(() => resolveEditablePath(workspace, '../outside.txt'));
  assert.throws(() => resolveEditablePath(workspace, 'package.json'));
});

test('reads starter files and writes an approved replacement atomically', async () => {
  const files = await readEditableProjectFiles(workspace);
  assert.equal(files['src/pages/index.astro'], '<h1>Starter</h1>');
  await writeApprovedProjectFile(workspace, 'src/pages/index.astro', '<h1>Approved</h1>');
  const updated = await readEditableProjectFiles(workspace);
  assert.equal(updated['src/pages/index.astro'], '<h1>Approved</h1>');
});

test('rejects a workspace outside the configured drafts root', () => {
  assert.throws(() => resolveWorkspace(join(root, '..', 'outside')));
});

test('rejects symlinked project directories', async () => {
  const outside = join(root, 'outside');
  mkdirSync(join(outside, 'pages'), { recursive: true });
  writeFileSync(join(outside, 'pages', 'index.astro'), '<h1>Outside</h1>');
  const linkWorkspace = join(root, 'customer-b', 'project-b');
  mkdirSync(join(linkWorkspace, 'src'), { recursive: true });
  symlinkSync(outside, join(linkWorkspace, 'src', 'pages'), 'dir');
  mkdirSync(join(linkWorkspace, 'src', 'styles'), { recursive: true });
  writeFileSync(join(linkWorkspace, 'src', 'styles', 'global.css'), 'body{}');
  await assert.rejects(() => readEditableProjectFiles(linkWorkspace));
});
