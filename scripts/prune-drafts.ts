import db from '../src/lib/server/db';
import { logger } from '../src/lib/server/logger';
import { getSettings } from '../src/lib/server/settings';
import { lstat, rm } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const root = resolve(process.env.DRAFTS_ROOT ?? './storage/drafts');
const now = Math.floor(Date.now() / 1000);
const cutoff = now - getSettings()['projects.draft_retention_days'] * 24 * 60 * 60;
const stale = db.prepare("SELECT id, workspace_path FROM drafts WHERE status != 'archived' AND last_activity_at < ?").all(cutoff) as
  { id: string; workspace_path: string }[];

let archived = 0;
for (const draft of stale) {
  const target = resolve(draft.workspace_path);
  const rel = relative(root, target);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    logger.warn('draft.prune.skipped_outside_root', { draftId: draft.id });
    continue;
  }
  try {
    const info = await lstat(target);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      logger.warn('draft.prune.skipped_unsafe_workspace', { draftId: draft.id });
      continue;
    }
    await rm(target, { recursive: true, force: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      logger.error('draft.prune.remove_failed', {
        draftId: draft.id,
        errorType: error instanceof Error ? error.name : 'UnknownError'
      });
      continue;
    }
  }
  db.prepare("UPDATE drafts SET status = 'archived', workspace_path = '', updated_at = ? WHERE id = ?")
    .run(now, draft.id);
  archived++;
}

// Remove expired authentication records during the same scheduled maintenance run.
const expiredSessions = db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(now).changes;
const oldMagicTokens = db.prepare('DELETE FROM magic_login_tokens WHERE expires_at <= ? OR (used_at IS NOT NULL AND used_at < ?)')
  .run(now, now - 24 * 60 * 60).changes;
const oldRateLimitRows = db.prepare('DELETE FROM auth_ip_rate_limits WHERE updated_at < ?')
  .run(now - 24 * 60 * 60).changes;

logger.info('maintenance.prune.completed', {
  archivedDrafts: archived,
  expiredSessions,
  removedMagicTokens: oldMagicTokens,
  removedRateLimitRows: oldRateLimitRows
});
