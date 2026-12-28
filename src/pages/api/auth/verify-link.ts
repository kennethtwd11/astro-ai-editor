import type { APIRoute } from 'astro';
import db from '../../../lib/server/db';
import { hashToken } from '../../../lib/server/auth';
import { createSession, SESSION_COOKIE } from '../../../lib/server/session';

export const prerender = process.env.GITHUB_PAGES === 'true';

export const GET: APIRoute = ({ url, cookies, redirect }) => {
  const token = url.searchParams.get('token');
  if (!token || token.length > 200) return redirect('/login/?error=invalid-link', 302);

  const now = Math.floor(Date.now() / 1000);
  const consume = db.transaction(() => {
    const row = db.prepare('SELECT id, user_id FROM magic_login_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?')
      .get(hashToken(token), now) as { id: string; user_id: string } | undefined;
    if (!row) return null;
    db.prepare('UPDATE magic_login_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now, row.id);
    return row.user_id;
  });
  const userId = consume();
  if (!userId) return redirect('/login/?error=expired-link', 302);

  const session = createSession(userId);
  cookies.set(SESSION_COOKIE, session.token, {
    httpOnly: true,
    secure: import.meta.env.PROD,
    sameSite: 'lax',
    path: '/',
    maxAge: 24 * 60 * 60
  });
  return redirect('/dashboard/', 302);
};
