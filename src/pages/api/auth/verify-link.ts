import type { APIRoute } from 'astro';
import db from '../../../lib/server/db';
import { hashToken } from '../../../lib/server/auth';
import { createSession, SESSION_COOKIE } from '../../../lib/server/session';

export const prerender = process.env.GITHUB_PAGES === 'true';

function confirmationPage(token: string): Response {
  const safeToken = token.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><title>Confirm sign in | Astro AI Editor</title>
<style>body{font-family:system-ui,sans-serif;background:#f3f6f3;color:#17251d;min-height:100vh;display:grid;place-items:center;margin:0;padding:20px;box-sizing:border-box}.card{max-width:420px;background:#fff;border:1px solid #e0e9e2;border-radius:16px;padding:32px;box-shadow:0 16px 45px #18362312}h1{margin-top:0}p{color:#68776d;line-height:1.6}button{background:#176b43;color:#fff;border:0;border-radius:8px;padding:13px 18px;font:inherit;font-weight:650;cursor:pointer;width:100%}</style></head>
<body><main class="card"><h1>Confirm your sign-in</h1><p>Continue to sign in to your Astro AI Editor workspace. This link can only be used once.</p>
<form method="post" action="/api/auth/verify-link"><input type="hidden" name="token" value="${safeToken}"><button type="submit">Continue to workspace</button></form></main></body></html>`, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY'
    }
  });
}

export const GET: APIRoute = ({ url }) => {
  const token = url.searchParams.get('token');
  if (!token || token.length > 200) {
    return new Response('Invalid sign-in link. Please request a new one.', {
      status: 400,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
    });
  }

  // GET requests only display confirmation. Email security scanners commonly
  // prefetch links; consuming the token requires an explicit form POST.
  return confirmationPage(token);
};

export const POST: APIRoute = async ({ request, url, cookies, redirect }) => {
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) {
    return new Response('Invalid request origin.', { status: 403 });
  }

  const form = await request.formData();
  const token = form.get('token');
  if (typeof token !== 'string' || !token || token.length > 200) {
    return redirect('/login/?error=invalid-link', 302);
  }

  const now = Math.floor(Date.now() / 1000);
  const consume = db.transaction(() => {
    const row = db.prepare('SELECT id, user_id FROM magic_login_tokens WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?')
      .get(hashToken(token), now) as { id: string; user_id: string } | undefined;
    if (!row) return null;
    const result = db.prepare('UPDATE magic_login_tokens SET used_at = ? WHERE id = ? AND used_at IS NULL').run(now, row.id);
    return result.changes === 1 ? row.user_id : null;
  });
  const userId = consume();
  if (!userId) return redirect('/login/?error=expired-link', 302);

  const session = createSession(userId);
  cookies.set(SESSION_COOKIE, session.token, {
    httpOnly: true,
    secure: import.meta.env.PROD,
    sameSite: 'lax',
    path: '/',
    maxAge: Math.max(1, session.expiresAt - now)
  });
  return redirect('/dashboard/', 302);
};
