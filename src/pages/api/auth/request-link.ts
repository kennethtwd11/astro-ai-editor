import type { APIRoute } from 'astro';
import { createHmac, randomUUID } from 'node:crypto';
import db from '../../../lib/server/db';
import { createOpaqueToken, hashToken, verifyPassword } from '../../../lib/server/auth';
import { sendMagicLink } from '../../../lib/server/mailer';
import { logger } from '../../../lib/server/logger';
import { getSettings } from '../../../lib/server/settings';

export const prerender = process.env.GITHUB_PAGES === 'true';

// A fixed dummy hash keeps the password-verification cost similar for unknown
// email addresses, reducing account-enumeration through response timing.
const DUMMY_PASSWORD_HASH = 'scrypt$8f4d2a6c9b1e7350c4a8d2e6f1039b7c$594e0a6d8dd0404cb8df4a94495150ecd2da6ce8e7cef8117b0f6cbff4ca9fc86ae4a0a0c41fbc1d527cb09ae42e5b2bfeaf3291719dc11239a858354c1afb0a';

function hashClientAddress(address: string): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error('SESSION_SECRET must contain at least 32 characters for IP rate limiting.');
  }
  return createHmac('sha256', secret).update(address).digest('hex');
}

export const POST: APIRoute = async ({ request, url, locals, clientAddress }) => {
  let magicTokenId: string | null = null;

  try {
    const settings = getSettings();
    const rateWindowSeconds = settings['security.ip_rate_window_minutes'] * 60;
    const maxIpAttempts = settings['security.ip_rate_limit'];
    const magicLinkTtlSeconds = settings['security.magic_link_ttl_minutes'] * 60;
    const now = Math.floor(Date.now() / 1000);
    const ipHash = hashClientAddress(clientAddress);
    const rate = db.prepare(`
      INSERT INTO auth_ip_rate_limits (ip_hash, window_started_at, attempts, updated_at)
      VALUES (?, ?, 1, ?)
      ON CONFLICT(ip_hash) DO UPDATE SET
        attempts = CASE
          WHEN auth_ip_rate_limits.window_started_at <= excluded.window_started_at - ? THEN 1
          ELSE auth_ip_rate_limits.attempts + 1
        END,
        window_started_at = CASE
          WHEN auth_ip_rate_limits.window_started_at <= excluded.window_started_at - ? THEN excluded.window_started_at
          ELSE auth_ip_rate_limits.window_started_at
        END,
        updated_at = excluded.updated_at
      RETURNING attempts
    `).get(ipHash, now, now, rateWindowSeconds, rateWindowSeconds) as { attempts: number };

    if (rate.attempts > maxIpAttempts) {
      logger.warn('auth.request_link.ip_rate_limited', { requestId: locals.requestId });
      return Response.json(
        { ok: false, message: 'Too many sign-in attempts. Please try again later.' },
        { status: 429, headers: { 'Retry-After': String(rateWindowSeconds) } }
      );
    }

    if (Number(request.headers.get('content-length') ?? 0) > 10000) {
      return Response.json({ ok: false, message: 'Request is too large.' }, { status: 413 });
    }
    let body: Record<string, unknown>;
    try {
      const rawBody = await request.text();
      if (rawBody.length > 10000) return Response.json({ ok: false, message: 'Request is too large.' }, { status: 413 });
      body = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      return Response.json({ ok: false, message: 'Invalid request body.' }, { status: 400 });
    }
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || email.length > 254 || !password || password.length > 1024) {
      return Response.json({ ok: false, message: 'Enter a valid email and password.' }, { status: 400 });
    }

    const user = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email) as
      { id: string; password_hash: string } | undefined;
    const passwordValid = await verifyPassword(password, user?.password_hash ?? DUMMY_PASSWORD_HASH);
    if (!user || !passwordValid) {
      return Response.json({ ok: false, message: 'Email or password is incorrect.' }, { status: 401 });
    }

    const recent = db.prepare('SELECT COUNT(*) AS count FROM magic_login_tokens WHERE user_id = ? AND created_at > ?')
      .get(user.id, now - rateWindowSeconds) as { count: number };
    if (recent.count >= settings['security.user_magic_link_limit']) {
      return Response.json({ ok: false, message: 'Too many requests. Please try again later.' }, { status: 429 });
    }

    const token = createOpaqueToken();
    magicTokenId = randomUUID();
    db.prepare('INSERT INTO magic_login_tokens (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(magicTokenId, user.id, hashToken(token), now + magicLinkTtlSeconds, now);
    const configuredOrigin = process.env.APP_URL ? new URL(process.env.APP_URL) : url;
    if (import.meta.env.PROD && configuredOrigin.protocol !== 'https:') {
      throw new Error('APP_URL must use HTTPS in production.');
    }
    const link = new URL(`${import.meta.env.BASE_URL}api/auth/verify-link`, configuredOrigin);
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
    return Response.json({ ok: false, message: 'Unable to process the sign-in request. Check server configuration.' }, { status: 503 });
  }
};
