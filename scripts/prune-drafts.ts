import db from '../src/lib/server/db';
import { lstat, rm } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

const root = resolve(process.env.DRAFTS_ROOT ?? './storage/drafts');
const cutoff = Math.floor(Date.now() / 1000) - 7 * 24 * 60 * 60;
const stale = db.prepare("SELECT id, workspace_path FROM drafts WHERE status != 'archived' AND last_activity_at < ?").all(cutoff) as
  { id: string; workspace_path: string }[];

let archived = 0;
for (const draft of stale) {
  const target = resolve(draft.workspace_path);
  const rel = relative(root, target);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    console.error('Skipped draft with workspace outside DRAFTS_ROOT:', draft.id);
    continue;
  }
  try {
    const info = await lstat(target);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      console.error('Skipped unsafe draft workspace:', draft.id);
      continue;
    }
    await rm(target, { recursive: true, force: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error('Could not remove draft workspace:', draft.id);
      continue;
    }
  }
  db.prepare("UPDATE drafts SET status = 'archived', workspace_path = '', updated_at = ? WHERE id = ?")
    .run(Math.floor(Date.now() / 1000), draft.id);
  archived++;
}
console.log(`Archived ${archived} inactive draft(s); retained their database metadata.`);
