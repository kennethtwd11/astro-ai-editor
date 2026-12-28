import { cp, lstat, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep, join } from 'node:path';
import db from '../src/lib/server/db';
import { logger } from '../src/lib/server/logger';

function isWithin(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel));
}

const draftsRoot = resolve(process.env.DRAFTS_ROOT ?? './storage/drafts');
const backupRoot = resolve(process.env.BACKUP_ROOT ?? './storage/backups');
if (isWithin(draftsRoot, backupRoot) || isWithin(backupRoot, draftsRoot)) {
  throw new Error('BACKUP_ROOT and DRAFTS_ROOT must be separate directories.');
}

await mkdir(backupRoot, { recursive: true });
const backupRootInfo = await lstat(backupRoot);
if (backupRootInfo.isSymbolicLink() || !backupRootInfo.isDirectory()) {
  throw new Error('Backup root is not a safe directory.');
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupDirectory = join(backupRoot, `backup-${stamp}`);
await mkdir(backupDirectory, { recursive: false, mode: 0o700 });

try {
  await db.backup(join(backupDirectory, 'editor.sqlite'));
  try {
    const draftsInfo = await lstat(draftsRoot);
    if (draftsInfo.isSymbolicLink() || !draftsInfo.isDirectory()) {
      throw new Error('Drafts root is not a safe directory.');
    }
    await cp(draftsRoot, join(backupDirectory, 'drafts'), {
      recursive: true,
      dereference: false,
      errorOnExist: true,
      force: false
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      await mkdir(join(backupDirectory, 'drafts'), { recursive: false, mode: 0o700 });
    } else {
      throw error;
    }
  }

  await writeFile(join(backupDirectory, 'manifest.json'), JSON.stringify({
    createdAt: new Date().toISOString(),
    database: 'editor.sqlite',
    drafts: 'drafts'
  }, null, 2) + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o600 });

  logger.info('maintenance.backup.completed', { backupName: `backup-${stamp}` });
  process.stdout.write(`Backup completed: ${backupDirectory}\n`);
} catch (error) {
  await rm(backupDirectory, { recursive: true, force: true });
  logger.error('maintenance.backup.failed', {
    errorType: error instanceof Error ? error.name : 'UnknownError'
  });
  throw error;
} finally {
  db.close();
}
