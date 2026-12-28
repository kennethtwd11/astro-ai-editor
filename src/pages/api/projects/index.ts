import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import { lstat, mkdir, rm, writeFile } from 'node:fs/promises';
import { relative, resolve, sep, isAbsolute } from 'node:path';
import db from '../../../lib/server/db';
import { getSessionUser, SESSION_COOKIE } from '../../../lib/server/session';
import { getSettings } from '../../../lib/server/settings';
import { logger } from '../../../lib/server/logger';

export const prerender = process.env.GITHUB_PAGES === 'true';

export const GET: APIRoute = ({ cookies }) => {
  const user = getSessionUser(cookies.get(SESSION_COOKIE)?.value);
  if (!user) return Response.json({ ok: false, message: 'Authentication required.' }, { status: 401 });
  const drafts = db.prepare(`
    SELECT id, title, status, created_at, updated_at, last_activity_at
    FROM drafts WHERE user_id = ? AND status != 'archived'
    ORDER BY updated_at DESC
  `).all(user.id);
  return Response.json({ ok: true, drafts }, { headers: { 'Cache-Control': 'no-store' } });
};

export const POST: APIRoute = async ({ request, cookies, url, locals }) => {
  const user = getSessionUser(cookies.get(SESSION_COOKIE)?.value);
  if (!user) return Response.json({ ok: false, message: 'Authentication required.' }, { status: 401 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return Response.json({ ok: false, message: 'Invalid request origin.' }, { status: 403 });
  if (Number(request.headers.get('content-length') ?? 0) > 10000) {
    return Response.json({ ok: false, message: 'Request is too large.' }, { status: 413 });
  }

  let workspacePath: string | null = null;
  try {
    const body = await request.json();
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    if (!title || title.length > 80) return Response.json({ ok: false, message: 'Enter a project name (1–80 characters).' }, { status: 400 });

    const settings = getSettings();
    const id = randomUUID();
    const safeTitle = title.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const root = resolve(process.env.DRAFTS_ROOT ?? './storage/drafts');
    workspacePath = resolve(root, user.id, id);
    const rel = relative(root, workspacePath);
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
      throw new Error('Generated workspace path is outside the configured drafts root.');
    }

    await mkdir(root, { recursive: true });
    const rootInfo = await lstat(root);
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) throw new Error('Drafts root is not a safe directory.');
    const userDirectory = resolve(root, user.id);
    try { await mkdir(userDirectory, { recursive: false }); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const userDirectoryInfo = await lstat(userDirectory);
    if (userDirectoryInfo.isSymbolicLink() || !userDirectoryInfo.isDirectory()) throw new Error('Customer workspace directory is not safe.');
    await mkdir(workspacePath, { recursive: false });
    await mkdir(resolve(workspacePath, 'src/pages'), { recursive: true });
    await mkdir(resolve(workspacePath, 'src/styles'), { recursive: true });
    await writeFile(resolve(workspacePath, 'package.json'), JSON.stringify({
      name: `customer-site-${id.slice(0, 8)}`,
      type: 'module',
      version: '1.0.0',
      private: true,
      engines: { node: '>=22.23.4' },
      scripts: { dev: 'astro dev', build: 'astro build', preview: 'astro preview' },
      dependencies: { astro: '^7.5.3' }
    }, null, 2) + '\n', { flag: 'wx' });
    await writeFile(resolve(workspacePath, 'astro.config.mjs'),
      "import { defineConfig } from 'astro/config';\nexport default defineConfig({ output: 'static' });\n",
      { flag: 'wx' });
    await writeFile(resolve(workspacePath, 'src/pages/index.astro'),
      `---
import '../styles/global.css';
---
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="description" content="A new website project." />
    <title>${safeTitle}</title>
  </head>
  <body>
    <main>
      <p class="eyebrow">NEW WEBSITE PROJECT</p>
      <h1>${safeTitle}</h1>
      <p>Your new Astro website workspace is ready.</p>
    </main>
  </body>
</html>
`,
      { flag: 'wx' });
    await writeFile(resolve(workspacePath, 'src/styles/global.css'),
      ":root{font-family:system-ui,sans-serif;color:#17251d;background:#f4f7f4}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:24px}main{max-width:720px}h1{font-size:clamp(2.5rem,7vw,5rem);letter-spacing:-.05em;margin:.5rem 0}.eyebrow{font-size:.75rem;letter-spacing:.14em;color:#28744d;font-weight:700}p{color:#607066;line-height:1.7}",
      { flag: 'wx' });
    await writeFile(resolve(workspacePath, 'README.md'),
      `# ${title}\n\nCustomer website project created in Astro AI Editor.\n\nThis workspace is isolated from the live website. Do not publish files until preview and approval safeguards are enabled.\n`,
      { flag: 'wx' });
    const now = Math.floor(Date.now() / 1000);
    const createProject = db.transaction(() => {
      const current = db.prepare("SELECT COUNT(*) AS count FROM drafts WHERE user_id = ? AND status != 'archived'")
        .get(user.id) as { count: number };
      if (current.count >= settings['projects.max_projects_per_user']) {
        throw new Error('PROJECT_LIMIT_REACHED');
      }
      db.prepare(`INSERT INTO drafts (id, user_id, title, status, workspace_path, created_at, updated_at, last_activity_at)
        VALUES (?, ?, ?, 'draft', ?, ?, ?, ?)`)
        .run(id, user.id, title, workspacePath, now, now, now);
    });
    createProject();

    logger.info('project.created', { requestId: locals.requestId, userId: user.id, projectId: id });
    return Response.json({ ok: true, project: { id, title, status: 'draft', created_at: now } }, { status: 201 });
  } catch (error) {
    if (workspacePath) {
      try { await rm(workspacePath, { recursive: true, force: true }); } catch { /* best-effort rollback */ }
    }
    if (error instanceof Error && error.message === 'PROJECT_LIMIT_REACHED') {
      return Response.json({ ok: false, message: 'You have reached the project limit for your account.' }, { status: 409 });
    }
    logger.error('project.create.failed', {
      requestId: locals.requestId,
      userId: user.id,
      errorType: error instanceof Error ? error.name : 'UnknownError'
    });
    return Response.json({ ok: false, message: 'Unable to create the project. Check server logs.' }, { status: 500 });
  }
};
