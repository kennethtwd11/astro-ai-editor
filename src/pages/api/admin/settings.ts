import type { APIRoute } from 'astro';
import { getSessionUser, SESSION_COOKIE } from '../../../lib/server/session';
import { getEnvironmentStatus, getSettings, updateSettings } from '../../../lib/server/settings';
import db from '../../../lib/server/db';
import { logger } from '../../../lib/server/logger';

export const prerender = process.env.GITHUB_PAGES === 'true';

function authorize(cookies: Parameters<APIRoute>[0]['cookies']) {
  return getSessionUser(cookies.get(SESSION_COOKIE)?.value);
}

export const GET: APIRoute = ({ cookies }) => {
  const user = authorize(cookies);
  if (!user) return Response.json({ ok: false, message: 'Authentication required.' }, { status: 401 });
  if (user.role !== 'admin') return Response.json({ ok: false, message: 'Administrator access required.' }, { status: 403 });
  const recentChanges = db.prepare(`
    SELECT settings_audit.setting_key, settings_audit.previous_value, settings_audit.new_value,
      settings_audit.created_at, users.email AS changed_by
    FROM settings_audit LEFT JOIN users ON users.id = settings_audit.updated_by
    ORDER BY settings_audit.created_at DESC LIMIT 20
  `).all();
  return Response.json({
    ok: true,
    settings: getSettings(),
    environment: getEnvironmentStatus(),
    recentChanges
  }, { headers: { 'Cache-Control': 'no-store' } });
};

export const PUT: APIRoute = async ({ request, cookies, url, locals }) => {
  const user = authorize(cookies);
  if (!user) return Response.json({ ok: false, message: 'Authentication required.' }, { status: 401 });
  if (user.role !== 'admin') return Response.json({ ok: false, message: 'Administrator access required.' }, { status: 403 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return Response.json({ ok: false, message: 'Invalid request origin.' }, { status: 403 });

  try {
    const body = await request.json();
    if (!body || typeof body !== 'object' || Array.isArray(body) || !body.values || typeof body.values !== 'object' || Array.isArray(body.values)) {
      return Response.json({ ok: false, message: 'Invalid settings payload.' }, { status: 400 });
    }
    const settings = updateSettings(body.values, user.id);
    logger.info('admin.settings.updated', {
      requestId: locals.requestId,
      adminUserId: user.id,
      changedKeys: Object.keys(body.values)
    });
    return Response.json({ ok: true, settings, environment: getEnvironmentStatus() });
  } catch (error) {
    logger.warn('admin.settings.update_rejected', {
      requestId: locals.requestId,
      errorType: error instanceof Error ? error.name : 'UnknownError'
    });
    return Response.json({
      ok: false,
      message: error instanceof Error ? error.message : 'Unable to update settings.'
    }, { status: 400 });
  }
};
