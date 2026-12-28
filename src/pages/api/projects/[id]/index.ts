import type { APIRoute } from 'astro';
import { lstat, rm } from 'node:fs/promises';
import db from '../../../../lib/server/db';
import { getSessionUser, SESSION_COOKIE } from '../../../../lib/server/session';
import { resolveWorkspace } from '../../../../lib/server/project-files';
import { logger } from '../../../../lib/server/logger';

export const prerender = process.env.GITHUB_PAGES === 'true';
export function getStaticPaths() { return []; }

export const DELETE: APIRoute = async ({ request, cookies, params, url, locals }) => {
  const user = getSessionUser(cookies.get(SESSION_COOKIE)?.value);
  if (!user) return Response.json({ ok: false, message: 'Authentication required.' }, { status: 401 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return Response.json({ ok: false, message: 'Invalid request origin.' }, { status: 403 });

  const project = db.prepare('SELECT id, workspace_path, status FROM drafts WHERE id = ? AND user_id = ?')
    .get(params.id, user.id) as { id: string; workspace_path: string; status: string } | undefined;
  if (!project) return Response.json({ ok: false, message: 'Project not found.' }, { status: 404 });
  if (project.status === 'archived') return Response.json({ ok: true, message: 'Project is already archived.' });

  const now = Math.floor(Date.now() / 1000);
  const claimed = db.prepare("UPDATE drafts SET status = 'archived', updated_at = ? WHERE id = ? AND user_id = ? AND status != 'archived'")
    .run(now, project.id, user.id);
  if (claimed.changes !== 1) return Response.json({ ok: false, message: 'Project is already being archived.' }, { status: 409 });

  try {
    const workspace = resolveWorkspace(project.workspace_path);
    const info = await lstat(workspace);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('Workspace is not a safe directory.');
    await rm(workspace, { recursive: true, force: true });
    db.prepare("UPDATE drafts SET workspace_path = '' WHERE id = ? AND user_id = ? AND status = 'archived'")
      .run(project.id, user.id);
    logger.info('project.archived', { requestId: locals.requestId, userId: user.id, projectId: project.id });
    return Response.json({ ok: true, message: 'Project archived and its draft files removed.' });
  } catch (error) {
    logger.error('project.archive.cleanup_failed', {
      requestId: locals.requestId,
      userId: user.id,
      projectId: project.id,
      errorType: error instanceof Error ? error.name : 'UnknownError'
    });
    return Response.json({ ok: false, message: 'Project was archived, but workspace cleanup needs maintenance. Contact an administrator.' }, { status: 500 });
  }
};
