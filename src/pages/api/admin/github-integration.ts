import type { APIRoute } from 'astro';
import { getSessionUser, SESSION_COOKIE } from '../../../lib/server/session';
import { deleteSecret, hasStoredSecret, setSecret } from '../../../lib/server/secrets';
import { clearGitHubTokenCache, listInstallationRepositories } from '../../../lib/server/github-app';
import { logger } from '../../../lib/server/logger';

export const prerender = process.env.GITHUB_PAGES === 'true';

function adminFromCookies(cookies: Parameters<APIRoute>[0]['cookies']) {
  const user = getSessionUser(cookies.get(SESSION_COOKIE)?.value);
  return user?.role === 'admin' ? user : null;
}

export const GET: APIRoute = ({ cookies }) => {
  const admin = adminFromCookies(cookies);
  if (!admin) return Response.json({ ok: false, message: 'Administrator access required.' }, { status: 403 });
  const configured = ['github.app_id', 'github.installation_id', 'github.private_key']
    .every((key) => hasStoredSecret(key) || Boolean(
      key === 'github.app_id' ? process.env.GITHUB_APP_ID :
      key === 'github.installation_id' ? process.env.GITHUB_APP_INSTALLATION_ID :
      process.env.GITHUB_APP_PRIVATE_KEY
    ));
  return Response.json({ ok: true, configured, managedInSettings: hasStoredSecret('github.app_id') }, {
    headers: { 'Cache-Control': 'no-store' }
  });
};

export const PUT: APIRoute = async ({ request, cookies, url, locals }) => {
  const admin = adminFromCookies(cookies);
  if (!admin) return Response.json({ ok: false, message: 'Administrator access required.' }, { status: 403 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return Response.json({ ok: false, message: 'Invalid request origin.' }, { status: 403 });
  try {
    const raw = await request.text();
    if (raw.length > 20000) return Response.json({ ok: false, message: 'Request is too large.' }, { status: 413 });
    const body = JSON.parse(raw) as { appId?: unknown; installationId?: unknown; privateKey?: unknown };
    const appId = typeof body.appId === 'string' ? body.appId.trim() : '';
    const installationId = typeof body.installationId === 'string' ? body.installationId.trim() : '';
    const privateKey = typeof body.privateKey === 'string' ? body.privateKey.trim() : '';
    if (!/^\d+$/.test(appId) || !/^\d+$/.test(installationId) || !privateKey.includes('PRIVATE KEY')) {
      return Response.json({ ok: false, message: 'Provide a numeric App ID, numeric installation ID, and valid PEM private key.' }, { status: 400 });
    }
    setSecret('github.app_id', appId, admin.id);
    setSecret('github.installation_id', installationId, admin.id);
    setSecret('github.private_key', privateKey, admin.id);
    clearGitHubTokenCache();
    logger.info('admin.github_integration.updated', { requestId: locals.requestId, adminUserId: admin.id });
    return Response.json({ ok: true, configured: true, message: 'GitHub App credentials saved encrypted.' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.warn('admin.github_integration.update_failed', { requestId: locals.requestId, adminUserId: admin.id, errorType: error instanceof Error ? error.name : 'UnknownError' });
    return Response.json({ ok: false, message: error instanceof Error ? error.message : 'Unable to save GitHub App credentials.' }, { status: 400 });
  }
};

export const POST: APIRoute = async ({ cookies, request, url, locals }) => {
  const admin = adminFromCookies(cookies);
  if (!admin) return Response.json({ ok: false, message: 'Administrator access required.' }, { status: 403 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return Response.json({ ok: false, message: 'Invalid request origin.' }, { status: 403 });
  try {
    const repositories = await listInstallationRepositories();
    logger.info('admin.github_integration.tested', { requestId: locals.requestId, adminUserId: admin.id, repositoryCount: repositories.length });
    return Response.json({
      ok: true,
      message: 'GitHub App connection successful.',
      repositories: repositories.map((repository) => ({
        id: repository.id,
        fullName: repository.full_name,
        private: repository.private,
        defaultBranch: repository.default_branch,
        url: repository.html_url
      }))
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.warn('admin.github_integration.test_failed', { requestId: locals.requestId, adminUserId: admin.id, errorType: error instanceof Error ? error.name : 'UnknownError' });
    return Response.json({ ok: false, message: error instanceof Error ? error.message : 'GitHub connection test failed.' }, { status: 503 });
  }
};

export const DELETE: APIRoute = ({ cookies, request, url, locals }) => {
  const admin = adminFromCookies(cookies);
  if (!admin) return Response.json({ ok: false, message: 'Administrator access required.' }, { status: 403 });
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return Response.json({ ok: false, message: 'Invalid request origin.' }, { status: 403 });
  for (const key of ['github.app_id', 'github.installation_id', 'github.private_key']) deleteSecret(key);
  clearGitHubTokenCache();
  logger.info('admin.github_integration.deleted', { requestId: locals.requestId, adminUserId: admin.id });
  return Response.json({ ok: true, message: 'Stored GitHub App credentials removed.' });
};
