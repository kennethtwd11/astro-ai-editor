import { createCipheriv, createDecipheriv, randomBytes, hkdfSync } from 'node:crypto';
import db from './db';

function encryptionKey(): Buffer {
  const master = process.env.SESSION_SECRET;
  if (!master || master.length < 32) throw new Error('SESSION_SECRET must contain at least 32 characters before storing API credentials.');
  return Buffer.from(hkdfSync('sha256', master, 'astro-ai-editor-secret-store', 'application-secrets-v1', 32));
}

export function hasStoredSecret(key: string): boolean {
  return Boolean(db.prepare('SELECT 1 FROM app_secrets WHERE secret_key = ?').get(key));
}

export function getSecret(key: string): string | null {
  const row = db.prepare('SELECT encrypted_value, iv, auth_tag FROM app_secrets WHERE secret_key = ?')
    .get(key) as { encrypted_value: string; iv: string; auth_tag: string } | undefined;
  if (!row) return null;
  const decipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(row.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(row.auth_tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(row.encrypted_value, 'base64')),
    decipher.final()
  ]).toString('utf8');
}

export function setSecret(key: string, value: string, userId: string): void {
  if (!value || value.length > 4096) throw new Error('API key must contain 1–4096 characters.');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  db.prepare(`INSERT INTO app_secrets (secret_key, encrypted_value, iv, auth_tag, updated_at, updated_by)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(secret_key) DO UPDATE SET encrypted_value = excluded.encrypted_value,
      iv = excluded.iv, auth_tag = excluded.auth_tag, updated_at = excluded.updated_at,
      updated_by = excluded.updated_by`)
    .run(key, encrypted.toString('base64'), iv.toString('base64'), cipher.getAuthTag().toString('base64'), Math.floor(Date.now() / 1000), userId);
}

export function deleteSecret(key: string): void {
  db.prepare('DELETE FROM app_secrets WHERE secret_key = ?').run(key);
}
