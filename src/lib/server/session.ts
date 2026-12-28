import { randomUUID } from 'node:crypto';
import db from './db';
import { createOpaqueToken, hashToken } from './auth';
import { getSettings } from './settings';

export const SESSION_COOKIE = 'astro_editor_session';
export function createSession(userId: string): { token: string; expiresAt: number } {
  const token = createOpaqueToken();
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + getSettings()['security.session_ttl_hours'] * 60 * 60;
  db.prepare('INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(randomUUID(), userId, hashToken(token), expiresAt, now);
  return { token, expiresAt };
}

export function getSessionUser(token: string | undefined): { id: string; email: string; role: 'admin' | 'customer' } | null {
  if (!token) return null;
  const now = Math.floor(Date.now() / 1000);
  const row = db.prepare(`
    SELECT users.id, users.email, users.role FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(hashToken(token), now) as { id: string; email: string; role: 'admin' | 'customer' } | undefined;
  return row ?? null;
}

export function revokeSession(token: string | undefined): void {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}
