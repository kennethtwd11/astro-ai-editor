import { randomUUID } from 'node:crypto';
import { lstat, readFile, rename, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';

export const EDITABLE_PROJECT_FILES = [
  'src/pages/index.astro',
  'src/styles/global.css'
] as const;

export type EditableProjectFile = (typeof EDITABLE_PROJECT_FILES)[number];

export function resolveWorkspace(workspacePath: string): string {
  const root = resolve(process.env.DRAFTS_ROOT ?? './storage/drafts');
  const workspace = resolve(workspacePath);
  const rel = relative(root, workspace);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new Error('Project workspace is outside the configured drafts root.');
  }
  return workspace;
}

export function resolveEditablePath(workspacePath: string, filePath: string): string {
  if (!EDITABLE_PROJECT_FILES.includes(filePath as EditableProjectFile)) {
    throw new Error('This project file is not editable through the AI editor.');
  }
  const workspace = resolveWorkspace(workspacePath);
  const target = resolve(workspace, filePath);
  const rel = relative(workspace, target);
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new Error('Invalid project file path.');
  }
  return target;
}

export async function resolveSafeWorkspaceDirectory(workspacePath: string): Promise<string> {
  const workspace = resolveWorkspace(workspacePath);
  const root = resolve(process.env.DRAFTS_ROOT ?? './storage/drafts');
  const rootInfo = await lstat(root);
  if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) {
    throw new Error('Drafts root is not a safe directory.');
  }
  const workspaceRel = relative(root, workspace);
  let currentDirectory = root;
  for (const segment of workspaceRel.split(sep)) {
    currentDirectory = resolve(currentDirectory, segment);
    const info = await lstat(currentDirectory);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error('Project workspace contains an unsafe directory.');
    }
  }
  return workspace;
}

async function assertSafeFilePath(workspacePath: string, filePath: string): Promise<string> {
  const workspace = await resolveSafeWorkspaceDirectory(workspacePath);
  const target = resolveEditablePath(workspace, filePath);
  const rel = relative(workspace, target);
  const segments = rel.split(sep);
  let current = workspace;
  for (const segment of segments.slice(0, -1)) {
    current = resolve(current, segment);
    const info = await lstat(current);
    if (info.isSymbolicLink() || !info.isDirectory()) {
      throw new Error('Project path contains an unsafe directory.');
    }
  }
  const fileInfo = await lstat(target);
  if (fileInfo.isSymbolicLink() || !fileInfo.isFile()) {
    throw new Error('Project file is not a regular file.');
  }
  return target;
}

export async function readEditableProjectFiles(workspacePath: string): Promise<Record<EditableProjectFile, string>> {
  const result = {} as Record<EditableProjectFile, string>;
  for (const filePath of EDITABLE_PROJECT_FILES) {
    const target = await assertSafeFilePath(workspacePath, filePath);
    const info = await lstat(target);
    if (info.size > 30_000) throw new Error('Project source file exceeds the editor context limit.');
    result[filePath] = await readFile(target, 'utf8');
  }
  return result;
}

export async function writeApprovedProjectFile(workspacePath: string, filePath: string, content: string): Promise<void> {
  if (content.length > 30_000) throw new Error('Proposed project file exceeds the size limit.');
  const target = await assertSafeFilePath(workspacePath, filePath);
  const parent = resolve(target, '..');

  const temporary = resolve(parent, `.${randomUUID()}.tmp`);
  await writeFile(temporary, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  await rename(temporary, target);
}
