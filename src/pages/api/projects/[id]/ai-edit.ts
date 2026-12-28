import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import db from '../../../../lib/server/db';
import { requestProjectEdits } from '../../../../lib/server/ai';
import { getSessionUser, SESSION_COOKIE } from '../../../../lib/server/session';
import { getSettings } from '../../../../lib/server/settings';
import { readEditableProjectFiles, resolveWorkspace, EDITABLE_PROJECT_FILES } from '../../../../lib/server/project-files';
import { logger } from '../../../../lib/server/logger';

export const prerender = process.env.GITHUB_PAGES === 'true';
export function getStaticPaths() { return []; }

function parseChanges(raw: string): { path: string; content: string }[] {
  const cleaned = raw.trim().replace(/^\u0060\u0060\u0060(?:json)?\s*/i, '').replace(/\s*\u0060\u0060\u0060$/, '');
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('AI response was not valid JSON.');
  const parsed = JSON.parse(cleaned.slice(start, end + 1)) as { changes?: unknown };
  if (!Array.isArray(parsed.changes)) throw new Error('AI response did not include a changes list.');
  if (parsed.changes.length > EDITABLE_PROJECT_FILES.length) throw new Error('AI returned too many file changes.');

  const seen = new Set<string>();
  return parsed.changes.map((item) => {
    if (!item || typeof item !== 'object') throw new Error('AI returned an invalid file change.');
    const change = item as { path?: unknown; content?: unknown };
    if (typeof change.path !== 'string' || !EDITABLE_PROJECT_FILES.includes(change.path as typeof EDITABLE_PROJECT_FILES[number])) {
      throw new Error('AI attempted to change a file outside the allowed editor scope.');
    }
    if (seen.has(change.path)) throw new Error('AI returned duplicate changes for one file.');
    seen.add(change.path);
    if (typeof change.content !== 'string' || change.content.length > 30_000) {
      throw new Error('AI returned file content that is empty or too large.');
    }
    return { path: change.path, content: change.content };
  });
}

export const POST: APIRoute = async ({ request, cookies, params, url, locals }) => {
  const user = getSessionUser(cookies.get(SESSION_COOKIE)?.value);
  if (!user) return Response.json({ ok: false, message: 'Authentication required.' }, { status: 401 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return Response.json({ ok: false, message: 'Invalid request origin.' }, { status: 403 });
  if (Number(request.headers.get('content-length') ?? 0) > 12_000) {
    return Response.json({ ok: false, message: 'Request is too large.' }, { status: 413 });
  }

  try {
    const raw = await request.text();
    if (raw.length > 12_000) return Response.json({ ok: false, message: 'Request is too large.' }, { status: 413 });
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw) as Record<string, unknown>; }
    catch { return Response.json({ ok: false, message: 'Invalid request body.' }, { status: 400 }); }

    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
    if (!prompt || prompt.length > 4000) {
      return Response.json({ ok: false, message: 'Enter an editing request (1–4,000 characters).' }, { status: 400 });
    }

    const projectId = params.id;
    if (!projectId) return Response.json({ ok: false, message: 'Project not found.' }, { status: 404 });
    const project = db.prepare("SELECT id, workspace_path FROM drafts WHERE id = ? AND user_id = ? AND status != 'archived'")
      .get(projectId, user.id) as { id: string; workspace_path: string } | undefined;
    if (!project) return Response.json({ ok: false, message: 'Project not found.' }, { status: 404 });

    if (!process.env.AI_API_KEY) {
      return Response.json({ ok: false, message: 'AI provider is not configured on the server.' }, { status: 503 });
    }
    const settings = getSettings();
    const usageDay = new Date().toISOString().slice(0, 10);
    const reserveRequest = db.transaction(() => {
      const row = db.prepare('SELECT request_count FROM ai_usage WHERE user_id = ? AND usage_day = ?')
        .get(user.id, usageDay) as { request_count: number } | undefined;
      if ((row?.request_count ?? 0) >= settings['ai.requests_per_day']) throw new Error('AI_DAILY_LIMIT');
      db.prepare(`INSERT INTO ai_usage (user_id, usage_day, request_count, input_tokens, output_tokens)
        VALUES (?, ?, 1, 0, 0) ON CONFLICT(user_id, usage_day)
        DO UPDATE SET request_count = ai_usage.request_count + 1`)
        .run(user.id, usageDay);
    });
    reserveRequest();

    const workspace = resolveWorkspace(project.workspace_path);
    const currentFiles = await readEditableProjectFiles(workspace);
    const completion = await requestProjectEdits(prompt, currentFiles);
    const changes = parseChanges(completion.content);
    if (!changes.length) {
      return Response.json({ ok: false, message: 'The AI could not propose a safe change for that request. Try a more specific instruction.' }, { status: 422 });
    }

    const now = Math.floor(Date.now() / 1000);
    const insertProposal = db.prepare(`INSERT INTO file_change_proposals
      (id, draft_id, user_id, file_path, old_content, new_content, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`);
    const saveProposals = db.transaction(() => {
      for (const change of changes) {
        insertProposal.run(randomUUID(), project.id, user.id, change.path, currentFiles[change.path as keyof typeof currentFiles], change.content, now);
      }
      db.prepare('UPDATE drafts SET updated_at = ?, last_activity_at = ? WHERE id = ? AND user_id = ?')
        .run(now, now, project.id, user.id);
      db.prepare('UPDATE ai_usage SET input_tokens = input_tokens + ?, output_tokens = output_tokens + ? WHERE user_id = ? AND usage_day = ?')
        .run(completion.inputTokens, completion.outputTokens, user.id, usageDay);
    });
    saveProposals();

    logger.info('project.ai.proposals_created', {
      requestId: locals.requestId,
      userId: user.id,
      projectId: project.id,
      proposalCount: changes.length,
      inputTokens: completion.inputTokens,
      outputTokens: completion.outputTokens
    });
    return Response.json({ ok: true, message: 'AI changes are ready for your review. Nothing has been applied yet.', proposalCount: changes.length });
  } catch (error) {
    if (error instanceof Error && error.message === 'AI_DAILY_LIMIT') {
      return Response.json({ ok: false, message: 'You have reached your daily AI editing limit.' }, { status: 429 });
    }
    logger.error('project.ai.request_failed', {
      requestId: locals.requestId,
      userId: user.id,
      projectId: params.id ?? null,
      errorType: error instanceof Error ? error.name : 'UnknownError'
    });
    return Response.json({ ok: false, message: 'Unable to generate a proposal. Check AI configuration and server logs.' }, { status: 503 });
  }
};
