import type { APIRoute } from 'astro';
import { getSessionUser, SESSION_COOKIE } from '../../../lib/server/session';
import { deleteSecret, hasStoredSecret, setSecret } from '../../../lib/server/secrets';
import { logger } from '../../../lib/server/logger';

export const prerender = process.env.GITHUB_PAGES === 'true';

export const GET: APIRoute = ({ cookies }) => {
  const user = getSessionUser(cookies.get(SESSION_COOKIE)?.value);
  if (!user) return Response.json({ ok: false, message: 'Authentication required.' }, { status: 401 });
  if (user.role !== 'admin') return Response.json({ ok: false, message: 'Administrator access required.' }, { status: 403 });
  return Response.json({
    ok: true,
    configured: hasStoredSecret('ai.api_key') || Boolean(process.env.AI_API_KEY),
    managedInSettings: hasStoredSecret('ai.api_key')
  }, { headers: { 'Cache-Control': 'no-store' } });
};

export const PUT: APIRoute = async ({ request, cookies, url, locals }) => {
  const user = getSessionUser(cookies.get(SESSION_COOKIE)?.value);
  if (!user) return Response.json({ ok: false, message: 'Authentication required.' }, { status: 401 });
  if (user.role !== 'admin') return Response.json({ ok: false, message: 'Administrator access required.' }, { status: 403 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return Response.json({ ok: false, message: 'Invalid request origin.' }, { status: 403 });
  try {
    const raw = await request.text();
    if (raw.length > 6000) return Response.json({ ok: false, message: 'Request is too large.' }, { status: 413 });
    const body = JSON.parse(raw) as { apiKey?: unknown };
    if (typeof body.apiKey !== 'string' || !body.apiKey.trim()) {
      return Response.json({ ok: false, message: 'Enter an API key.' }, { status: 400 });
    }
    setSecret('ai.api_key', body.apiKey.trim(), user.id);
    logger.info('admin.ai_credentials.updated', { requestId: locals.requestId, adminUserId: user.id });
    return Response.json({ ok: true, configured: true, message: 'AI API key saved securely.' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.warn('admin.ai_credentials.update_failed', { requestId: locals.requestId, adminUserId: user.id, errorType: error instanceof Error ? error.name : 'UnknownError' });
    return Response.json({ ok: false, message: error instanceof Error ? error.message : 'Unable to save API key.' }, { status: 400 });
  }
};

export const DELETE: APIRoute = ({ cookies, request, url, locals }) => {
  const user = getSessionUser(cookies.get(SESSION_COOKIE)?.value);
  if (!user) return Response.json({ ok: false, message: 'Authentication required.' }, { status: 401 });
  if (user.role !== 'admin') return Response.json({ ok: false, message: 'Administrator access required.' }, { status: 403 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return Response.json({ ok: false, message: 'Invalid request origin.' }, { status: 403 });
  deleteSecret('ai.api_key');
  logger.info('admin.ai_credentials.deleted', { requestId: locals.requestId, adminUserId: user.id });
  return Response.json({ ok: true, message: process.env.AI_API_KEY ? 'Stored key removed. The hosting environment key remains active.' : 'Stored AI API key removed.' });
};
