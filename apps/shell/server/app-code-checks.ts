import { readFileSync } from 'node:fs';
import { mkdir, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileBuffered } from '@jini-ai/platform/shell';
import { ToolInputError } from '@jini-ai/core';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';
import { isEditableSourcePath, type Files, type WorkspaceSource } from '../src/shared/contracts.ts';
import shell from '../package.json' with { type: 'json' };
import { sanitizedAppEnv, withAppTaskStage } from './app-task-stage.ts';

export const checkEntry = 'jenzi-check.mjs';
const script = 'node ' + checkEntry;
const trusted = readFileSync(new URL('../../../examples/linked-task-list/jenzi-check.mjs', import.meta.url), 'utf8');
const toolchain = fileURLToPath(new URL('../node_modules/', import.meta.url));
const tools = ['eslint', 'eslint-plugin-sonarjs', '@typescript-eslint/parser', 'typescript', 'dependency-cruiser', 'oxlint'];
const pins = shell.devDependencies as Record<string, string>;

function managedManifest(text: string) {
  const pkg = JSON.parse(text);
  if (pkg.scripts?.check !== undefined && pkg.scripts.check !== script) {
    throw new ToolInputError({ message: 'This app already has its own check command. Keep it or rename it before adding Jenzi checks.' });
  }
  const devDependencies = { ...pkg.devDependencies };
  for (const name of tools) {
    if (!pins[name] || pkg.dependencies?.[name] || devDependencies[name] && devDependencies[name] !== pins[name]) {
      throw new ToolInputError({ message: 'Review the conflicting ' + name + ' dependency before adding code checks.' });
    }
    devDependencies[name] = pins[name];
  }
  return JSON.stringify({ ...pkg, scripts: { ...pkg.scripts, check: script }, devDependencies }, null, 2) + '\n';
}

/** Preserve linked apps' signed manifest/lock pair. Older pinned apps opt into the managed checker only. */
export function codeCheckPatch(files: Files): Files {
  if (Object.hasOwn(files, checkEntry)) throw new ToolInputError({ message: 'Review the existing ' + checkEntry + ' before adding code checks.' });
  const pkg = files['package.json'];
  if (!pkg) throw new ToolInputError({ message: 'Save the app before adding code checks.' });
  return { [checkEntry]: trusted, ...(!files['package-lock.json'] && { 'package.json': managedManifest(pkg) }) };
}

export function withCodeChecks(files: Files): Files {
  return { ...files, ...codeCheckPatch(files) };
}

/** Only pinned tool packages are linked into an otherwise source-only, disposable directory. */
async function linkTools(cwd: string) {
  for (const name of tools) {
    const link = join(cwd, 'node_modules', name);
    await mkdir(dirname(link), { recursive: true });
    await symlink(join(toolchain, name), link, 'junction');
  }
}

export async function checkAppCode({ id, source, read, signal }: {
  id: string; source: WorkspaceSource; signal: AbortSignal;
  read: (id: string, signal: AbortSignal) => Promise<WorkspaceSource>;
}) {
  const revision = source.revision.revisionId;
  if (!Object.hasOwn(source.files, checkEntry)) return { ok: false, revision, output: 'Choose Add code checks in the workspace first.' };
  if (source.files[checkEntry] !== trusted) return { ok: false, revision, output: 'The saved checker differs from the Jenzi version. Review it before continuing.' };
  const files = Object.fromEntries(Object.entries(source.files).filter(([path]) => isEditableSourcePath(path) && /\.[jt]sx?$/.test(path)));
  if (!Object.keys(files).length) return { ok: false, revision, output: 'Save some source code first.' };
  // Never start the app's script, import its config, or run an install. Even the entry bytes come from Jenzi.
  const result = await withAppTaskStage({ files: { ...files, [checkEntry]: trusted }, signal }, async cwd => {
    await linkTools(cwd);
    signal.throwIfAborted();
    return execFileBuffered(process.execPath, ['--max-old-space-size=512', checkEntry],
      { cwd, env: sanitizedAppEnv(cwd), signal, timeout: 45_000, maxBuffer: 128_000 });
  });
  signal.throwIfAborted();
  const latest = await read(id, signal);
  if (latest.revision.generation !== source.revision.generation || latest.revision.revisionId !== revision) {
    throw new ToolInputError({ message: 'Source changed during code checks. Run them again on the current revision.' });
  }
  const completed = result.ok && /Code checks passed · \d+ source files\.$/.test(result.stdout);
  const detail = result.stdout || 'Code checks could not finish. Check the Jenzi tool installation and try again.';
  const output = redactSecretShapes({ text: detail.slice(0, 8000), policy: {} }).text;
  return { ok: completed, revision, output };
}
