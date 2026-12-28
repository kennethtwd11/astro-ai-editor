import { createSign } from 'node:crypto';
import { getSecret } from './secrets';

const API_VERSION = '2022-11-28';
let cachedToken: { token: string; expiresAt: number } | null = null;

function credentials() {
  const appId = getSecret('github.app_id') ?? process.env.GITHUB_APP_ID ?? '';
  const installationId = getSecret('github.installation_id') ?? process.env.GITHUB_APP_INSTALLATION_ID ?? '';
  const privateKey = (getSecret('github.private_key') ?? process.env.GITHUB_APP_PRIVATE_KEY ?? '').replace(/\\n/g, '\n');
  if (!/^\d+$/.test(appId) || !/^\d+$/.test(installationId) || !privateKey.includes('PRIVATE KEY')) {
    throw new Error('Configure GitHub App ID, installation ID, and private key in Admin Settings.');
  }
  return { appId, installationId, privateKey };
}

function base64url(value: string): string {
  return Buffer.from(value).toString('base64url');
}

function createAppJwt(appId: string, privateKey: string): string {
  const now = Math.floor(Date.now() / 1000);
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({ iat: now - 60, exp: now + 8 * 60, iss: appId }));
  const unsigned = `${header}.${payload}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  return `${unsigned}.${signer.sign(privateKey).toString('base64url')}`;
}

async function githubFetch(url: string, token: string): Promise<Response> {
  return fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': API_VERSION,
      'User-Agent': 'Astro-AI-Editor'
    },
    signal: AbortSignal.timeout(15000)
  });
}

export async function getInstallationToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.token;
  const { appId, installationId, privateKey } = credentials();
  const jwt = createAppJwt(appId, privateKey);
  const response = await fetch(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jwt}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': API_VERSION,
      'Content-Type': 'application/json',
      'User-Agent': 'Astro-AI-Editor'
    },
    body: '{}',
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`GitHub App token request failed (HTTP ${response.status}). Check the App ID, private key, installation ID, and installation permissions.`);
  const payload = await response.json() as { token?: string; expires_at?: string };
  if (!payload.token) throw new Error('GitHub did not return an installation access token.');
  cachedToken = { token: payload.token, expiresAt: payload.expires_at ? Date.parse(payload.expires_at) : Date.now() + 50 * 60_000 };
  return payload.token;
}

export async function listInstallationRepositories(): Promise<Array<{ id: number; full_name: string; private: boolean; default_branch: string; html_url: string }>> {
  const token = await getInstallationToken();
  const repositories: Array<{ id: number; full_name: string; private: boolean; default_branch: string; html_url: string }> = [];
  let page = 1;
  while (page <= 10) {
    const response = await githubFetch(`https://api.github.com/installation/repositories?per_page=100&page=${page}`, token);
    if (!response.ok) throw new Error(`Unable to list installed repositories (HTTP ${response.status}).`);
    const payload = await response.json() as { repositories?: typeof repositories };
    const batch = payload.repositories ?? [];
    repositories.push(...batch);
    if (batch.length < 100) break;
    page += 1;
  }
  return repositories;
}

export function clearGitHubTokenCache(): void {
  cachedToken = null;
}
