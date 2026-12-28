import type { APIRoute } from 'astro';
import db from '../../../lib/server/db';
import { hashPassword, verifyPassword } from '../../../lib/server/auth';
import { createSession, getSessionUser, SESSION_COOKIE } from '../../../lib/server/session';
import { logger } from '../../../lib/server/logger';

export const prerender = process.env.GITHUB_PAGES === 'true';

export const POST: APIRoute = async ({ request, cookies, url, locals }) => {
  const user = getSessionUser(cookies.get(SESSION_COOKIE)?.value);
  if (!user) return Response.json({ ok: false, message: 'Authentication required.' }, { status: 401 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return Response.json({ ok: false, message: 'Invalid request origin.' }, { status: 403 });

  try {
    if (Number(request.headers.get('content-length') ?? 0) > 5000) {
      return Response.json({ ok: false, message: 'Request is too large.' }, { status: 413 });
    }
    const raw = await request.text();
    if (raw.length > 5000) return Response.json({ ok: false, message: 'Request is too large.' }, { status: 413 });
    let body: Record<string, unknown>;
    try { body = JSON.parse(raw) as Record<string, unknown>; }
    catch { return Response.json({ ok: false, message: 'Invalid request body.' }, { status: 400 }); }

    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (newPassword.length < 12 || newPassword.length > 1024) {
      return Response.json({ ok: false, message: 'New password must be at least 12 characters.' }, { status: 400 });
    }

    const account = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as
      { password_hash: string } | undefined;
    if (!account || !(await verifyPassword(currentPassword, account.password_hash))) {
      return Response.json({ ok: false, message: 'Current password is incorrect.' }, { status: 401 });
    }

    const newHash = await hashPassword(newPassword);
    const now = Math.floor(Date.now() / 1000);
    const update = db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?')
        .run(newHash, now, user.id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
      db.prepare('DELETE FROM magic_login_tokens WHERE user_id = ?').run(user.id);
    });
    update();

    const session = createSession(user.id);
    cookies.set(SESSION_COOKIE, session.token, {
      httpOnly: true,
      secure: import.meta.env.PROD,
      sameSite: 'lax',
      path: '/',
      maxAge: Math.max(1, session.expiresAt - now)
    });

    logger.info('auth.password.changed', { requestId: locals.requestId, userId: user.id });
    return Response.json({ ok: true, message: 'Password updated. Other active sessions have been signed out.' });
  } catch (error) {
    logger.error('auth.password.change_failed', {
      requestId: locals.requestId,
      userId: user.id,
      errorType: error instanceof Error ? error.name : 'UnknownError'
    });
    return Response.json({ ok: false, message: 'Unable to update your password. Check server logs.' }, { status: 500 });
  }
};
