import type { APIRoute } from 'astro';
import db from '../../../../lib/server/db';
import { getSessionUser, SESSION_COOKIE } from '../../../../lib/server/session';
import { readEditableProjectFiles, resolveWorkspace, writeApprovedProjectFile } from '../../../../lib/server/project-files';
import { logger } from '../../../../lib/server/logger';

export const prerender = process.env.GITHUB_PAGES === 'true';
export function getStaticPaths() { return []; }

export const POST: APIRoute = async ({ request, cookies, params, url, locals }) => {
  const user = getSessionUser(cookies.get(SESSION_COOKIE)?.value);
  if (!user) return Response.json({ ok: false, message: 'Authentication required.' }, { status: 401 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return Response.json({ ok: false, message: 'Invalid request origin.' }, { status: 403 });

  try {
    const raw = await request.text();
    if (raw.length > 1000) return Response.json({ ok: false, message: 'Request is too large.' }, { status: 413 });
    const body = JSON.parse(raw) as { action?: unknown };
    if (body.action !== 'approve' && body.action !== 'reject' && body.action !== 'rollback') {
      return Response.json({ ok: false, message: 'Choose approve, reject, or rollback.' }, { status: 400 });
    }

    const proposal = db.prepare(`
      SELECT proposals.id, proposals.draft_id, proposals.file_path, proposals.old_content,
        proposals.new_content, proposals.status, proposals.rolled_back_at, drafts.workspace_path
      FROM file_change_proposals AS proposals
      JOIN drafts ON drafts.id = proposals.draft_id
      WHERE proposals.id = ? AND proposals.user_id = ? AND drafts.user_id = ?
        AND drafts.status != 'archived'
    `).get(params.proposalId, user.id, user.id) as {
      id: string; draft_id: string; file_path: string; old_content: string; new_content: string;
      status: string; rolled_back_at: number | null; workspace_path: string;
    } | undefined;
    if (!proposal) return Response.json({ ok: false, message: 'Proposal not found.' }, { status: 404 });
    const now = Math.floor(Date.now() / 1000);
    if (body.action === 'rollback') {
      if (proposal.status !== 'approved' || proposal.rolled_back_at !== null) {
        return Response.json({ ok: false, message: 'Only an approved change that has not already been rolled back can be reverted.' }, { status: 409 });
      }
      const claimedRollback = db.prepare("UPDATE file_change_proposals SET status = 'applying' WHERE id = ? AND status = 'approved' AND rolled_back_at IS NULL")
        .run(proposal.id);
      if (claimedRollback.changes !== 1) return Response.json({ ok: false, message: 'This proposal is already being reviewed.' }, { status: 409 });
      try {
        const workspace = resolveWorkspace(proposal.workspace_path);
        const files = await readEditableProjectFiles(workspace);
        const currentContent = files[proposal.file_path as keyof typeof files];
        if (currentContent !== proposal.new_content) {
          db.prepare("UPDATE file_change_proposals SET status = 'approved' WHERE id = ? AND status = 'applying'").run(proposal.id);
          return Response.json({ ok: false, message: 'This file has changed since approval. A safe automatic rollback is not possible.' }, { status: 409 });
        }
        await writeApprovedProjectFile(workspace, proposal.file_path, proposal.old_content);
        const finishRollback = db.transaction(() => {
          db.prepare("UPDATE file_change_proposals SET status = 'approved', rolled_back_at = ? WHERE id = ? AND status = 'applying'")
            .run(now, proposal.id);
          db.prepare('UPDATE drafts SET updated_at = ?, last_activity_at = ? WHERE id = ? AND user_id = ?')
            .run(now, now, proposal.draft_id, user.id);
        });
        finishRollback();
      } catch (error) {
        db.prepare("UPDATE file_change_proposals SET status = 'approved' WHERE id = ? AND status = 'applying'").run(proposal.id);
        throw error;
      }
      logger.info('project.ai.proposal_rolled_back', { requestId: locals.requestId, userId: user.id, proposalId: proposal.id });
      return Response.json({ ok: true, status: 'rolled_back', message: 'The previous file content has been restored in this draft.' });
    }

    if (proposal.status !== 'pending') {
      return Response.json({ ok: false, message: 'This proposal has already been reviewed.' }, { status: 409 });
    }

    if (body.action === 'reject') {
      const result = db.prepare("UPDATE file_change_proposals SET status = 'rejected', reviewed_at = ? WHERE id = ? AND status = 'pending'")
        .run(now, proposal.id);
      if (result.changes !== 1) return Response.json({ ok: false, message: 'This proposal has already been reviewed.' }, { status: 409 });
      logger.info('project.ai.proposal_rejected', { requestId: locals.requestId, userId: user.id, proposalId: proposal.id });
      return Response.json({ ok: true, status: 'rejected' });
    }

    const claimed = db.prepare("UPDATE file_change_proposals SET status = 'applying' WHERE id = ? AND status = 'pending'")
      .run(proposal.id);
    if (claimed.changes !== 1) return Response.json({ ok: false, message: 'This proposal is already being reviewed.' }, { status: 409 });

    try {
      const workspace = resolveWorkspace(proposal.workspace_path);
      const files = await readEditableProjectFiles(workspace);
      const currentContent = files[proposal.file_path as keyof typeof files];
      if (currentContent !== proposal.old_content) {
        db.prepare("UPDATE file_change_proposals SET status = 'pending' WHERE id = ? AND status = 'applying'").run(proposal.id);
        return Response.json({ ok: false, message: 'This file changed after the proposal was generated. Ask the AI to create a fresh proposal.' }, { status: 409 });
      }

      await writeApprovedProjectFile(workspace, proposal.file_path, proposal.new_content);
      const finish = db.transaction(() => {
        db.prepare("UPDATE file_change_proposals SET status = 'approved', reviewed_at = ? WHERE id = ? AND status = 'applying'")
          .run(now, proposal.id);
        db.prepare('UPDATE drafts SET updated_at = ?, last_activity_at = ? WHERE id = ? AND user_id = ?')
          .run(now, now, proposal.draft_id, user.id);
      });
      finish();
    } catch (error) {
      db.prepare("UPDATE file_change_proposals SET status = 'pending' WHERE id = ? AND status = 'applying'").run(proposal.id);
      throw error;
    }

    logger.info('project.ai.proposal_approved', {
      requestId: locals.requestId,
      userId: user.id,
      projectId: proposal.draft_id,
      proposalId: proposal.id,
      filePath: proposal.file_path
    });
    return Response.json({ ok: true, status: 'approved', message: 'The approved change has been applied to this draft only.' });
  } catch (error) {
    logger.error('project.ai.proposal_review_failed', {
      requestId: locals.requestId,
      userId: user.id,
      proposalId: params.proposalId ?? null,
      errorType: error instanceof Error ? error.name : 'UnknownError'
    });
    return Response.json({ ok: false, message: 'Unable to review this proposal. Check server logs.' }, { status: 500 });
  }
};
