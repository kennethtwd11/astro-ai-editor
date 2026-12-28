import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import db from '../../../lib/server/db';
import { hashPassword } from '../../../lib/server/auth';
import { getSessionUser, SESSION_COOKIE } from '../../../lib/server/session';
import { logger } from '../../../lib/server/logger';

export const prerender = process.env.GITHUB_PAGES === 'true';

function getAdmin(cookies: Parameters<APIRoute>[0]['cookies']) {
  const user = getSessionUser(cookies.get(SESSION_COOKIE)?.value);
  return user?.role === 'admin' ? user : null;
}

export const GET: APIRoute = ({ cookies }) => {
  const admin = getAdmin(cookies);
  if (!admin) return Response.json({ ok: false, message: 'Administrator access required.' }, { status: 403 });
  const users = db.prepare(`
    SELECT users.id, users.email, users.role, users.created_at,
      (SELECT COUNT(*) FROM drafts WHERE drafts.user_id = users.id AND drafts.status != 'archived') AS project_count
    FROM users ORDER BY users.created_at DESC LIMIT 200
  `).all();
  return Response.json({ ok: true, users }, { headers: { 'Cache-Control': 'private, no-store' } });
};

export const POST: APIRoute = async ({ request, cookies, url, locals }) => {
  const admin = getAdmin(cookies);
  if (!admin) return Response.json({ ok: false, message: 'Administrator access required.' }, { status: 403 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return Response.json({ ok: false, message: 'Invalid request origin.' }, { status: 403 });

  try {
    if (Number(request.headers.get('content-length') ?? 0) > 10000) {
      return Response.json({ ok: false, message: 'Request is too large.' }, { status: 413 });
    }
    const raw = await request.text();
    if (raw.length > 10000) return Response.json({ ok: false, message: 'Request is too large.' }, { status: 413 });
    const body = JSON.parse(raw) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const requestedRole = body.role === 'admin' ? 'admin' : body.role === 'client' || body.role === undefined ? 'customer' : null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return Response.json({ ok: false, message: 'Enter a valid email address.' }, { status: 400 });
    }
    if (password.length < 12 || password.length > 1024) {
      return Response.json({ ok: false, message: 'Temporary password must be 12–1024 characters.' }, { status: 400 });
    }
    if (!requestedRole) return Response.json({ ok: false, message: 'Role must be Admin or Client.' }, { status: 400 });
    const passwordHash = await hashPassword(password);
    const now = Math.floor(Date.now() / 1000);
    const id = randomUUID();
    try {
      db.prepare('INSERT INTO users (id, email, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, email, passwordHash, requestedRole, now, now);
    } catch (error) {
      if (error instanceof Error && error.message.includes('UNIQUE')) {
        return Response.json({ ok: false, message: 'An account with that email already exists.' }, { status: 409 });
      }
      throw error;
    }
    logger.info('admin.user.created', { requestId: locals.requestId, adminUserId: admin.id, createdUserId: id, role: requestedRole });
    return Response.json({ ok: true, user: { id, email, role: requestedRole === 'admin' ? 'admin' : 'client', created_at: now } }, { status: 201 });
  } catch (error) {
    logger.warn('admin.user.create_rejected', {
      requestId: locals.requestId,
      adminUserId: admin.id,
      errorType: error instanceof Error ? error.name : 'UnknownError'
    });
    return Response.json({ ok: false, message: 'Unable to create account. Check the submitted details.' }, { status: 400 });
  }
};

export const PUT: APIRoute = async ({ request, cookies, url, locals }) => {
  const admin = getAdmin(cookies);
  if (!admin) return Response.json({ ok: false, message: 'Administrator access required.' }, { status: 403 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return Response.json({ ok: false, message: 'Invalid request origin.' }, { status: 403 });
  try {
    const raw = await request.text();
    if (raw.length > 3000) return Response.json({ ok: false, message: 'Request is too large.' }, { status: 413 });
    const body = JSON.parse(raw) as { userId?: unknown; role?: unknown };
    const userId = typeof body.userId === 'string' ? body.userId : '';
    const role = body.role === 'admin' ? 'admin' : body.role === 'client' ? 'customer' : null;
    if (!userId || !role) return Response.json({ ok: false, message: 'Select a user and a valid role.' }, { status: 400 });
    if (userId === admin.id) return Response.json({ ok: false, message: 'You cannot change your own administrator role.' }, { status: 409 });
    const target = db.prepare('SELECT id, role FROM users WHERE id = ?').get(userId) as { id: string; role: string } | undefined;
    if (!target) return Response.json({ ok: false, message: 'User not found.' }, { status: 404 });
    if (target.role === 'admin' && role !== 'admin') {
      const adminCount = db.prepare("SELECT COUNT(*) AS count FROM users WHERE role = 'admin'").get() as { count: number };
      if (adminCount.count <= 1) return Response.json({ ok: false, message: 'The last administrator cannot be demoted.' }, { status: 409 });
    }
    db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?')
      .run(role, Math.floor(Date.now() / 1000), userId);
    logger.info('admin.user.role_updated', { requestId: locals.requestId, adminUserId: admin.id, targetUserId: userId, role });
    return Response.json({ ok: true, role: role === 'admin' ? 'admin' : 'client' });
  } catch (error) {
    logger.warn('admin.user.role_update_failed', { requestId: locals.requestId, adminUserId: admin.id, errorType: error instanceof Error ? error.name : 'UnknownError' });
    return Response.json({ ok: false, message: 'Unable to update account role.' }, { status: 400 });
  }
};
