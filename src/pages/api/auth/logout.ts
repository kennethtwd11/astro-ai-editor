import type { APIRoute } from 'astro';
import { revokeSession, SESSION_COOKIE } from '../../../lib/server/session';

export const prerender = process.env.GITHUB_PAGES === 'true';

export const POST: APIRoute = ({ cookies, redirect }) => {
  revokeSession(cookies.get(SESSION_COOKIE)?.value);
  cookies.delete(SESSION_COOKIE, { path: '/' });
  return redirect('/login/', 303);
};
