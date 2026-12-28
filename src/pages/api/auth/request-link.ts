import type { APIRoute } from 'astro';
import { randomUUID } from 'node:crypto';
import db from '../../../lib/server/db';
import { createOpaqueToken, hashToken, verifyPassword } from '../../../lib/server/auth';
import { sendMagicLink } from '../../../lib/server/mailer';
import { logger } from '../../../lib/server/logger';

export const prerender = process.env.GITHUB_PAGES === 'true';

export const POST: APIRoute = async ({ request, url, locals }) => {
  let magicTokenId: string | null = null;

  try {
    const body = await request.json();
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || email.length > 254 || !password || password.length > 1024) {
      return Response.json({ ok: false, message: 'Enter a valid email and password.' }, { status: 400 });
    }

    const user = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email) as
      { id: string; password_hash: string } | undefined;
    if (!user || !(await verifyPassword(password, user.password_hash))) {
      return Response.json({ ok: false, message: 'Email or password is incorrect.' }, { status: 401 });
    }

    const now = Math.floor(Date.now() / 1000);
    const recent = db.prepare('SELECT COUNT(*) AS count FROM magic_login_tokens WHERE user_id = ? AND created_at > ?')
      .get(user.id, now - 15 * 60) as { count: number };
    if (recent.count >= 5) {
      return Response.json({ ok: false, message: 'Too many requests. Please try again later.' }, { status: 429 });
    }

    const token = createOpaqueToken();
    magicTokenId = randomUUID();
    db.prepare('INSERT INTO magic_login_tokens (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(magicTokenId, user.id, hashToken(token), now + 15 * 60, now);
    const link = new URL(`${import.meta.env.BASE_URL}api/auth/verify-link`, url.origin);
    link.searchParams.set('token', token);
    await sendMagicLink(email, link.toString());

    return Response.json({ ok: true, message: 'If the details are correct, a sign-in link has been sent to your email.' });
  } catch (error) {
    // A token must never remain valid when delivery failed.
    if (magicTokenId) {
      try {
        db.prepare('DELETE FROM magic_login_tokens WHERE id = ? AND used_at IS NULL').run(magicTokenId);
      } catch {
        logger.error('auth.request_link.token_cleanup_failed', { requestId: locals.requestId });
      }
    }

    logger.error('auth.request_link.failed', {
      requestId: locals.requestId,
      errorType: error instanceof Error ? error.name : 'UnknownError'
    });
    return Response.json({ ok: false, message: 'Unable to send the sign-in link. Check server email configuration.' }, { status: 503 });
  }
};
