import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { mkdir, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileBuffered, type BufferedCommandResult } from '@jini-ai/platform/shell';
import { ToolInputError } from '@jini-ai/core';
import { describeChildExit } from '@jini-ai/core/redaction';
import { redactSecretShapes } from '@jini-ai/diagnostics/redaction/secrets-only';
import { appFaces, hasReactWeb, inSourceRoots, isEditableSourcePath, isProjectModule, sourceLayout, type Files, type WorkspaceSource } from '../src/shared/contracts.ts';
import shell from '../package.json' with { type: 'json' };
import { sanitizedAppEnv, withAppTaskStage } from './app-task-stage.ts';
import { generatedChecker, generatedCheckPath } from './generated-app-check.ts';
import { phoneScreenWarnings } from './phone-screen-check.ts';

export const checkEntry = 'jenzi-check.mjs';
const script = 'node ' + checkEntry;
// Recognize prior Jenzi scaffolds without updating existing apps or running their copies.
const previousCheckers = new Set([
  '01b560a605fe4c4de8f528e4bccb8d77e2192ab28e645d6599a6ae690c23add7',
  'ddd64d671a93c21b90baa1c3cb328c147e4a0ed02badb7e332392e461e7aaae6',
  '494a9504d2b92732ac3076254faf0ae392f9a94338ce3f82108f4930a04598ab',
]);
const knownChecker = (text: string, trusted: string) => text === trusted || previousCheckers.has(createHash('sha256').update(text).digest('hex'));
const toolchain = fileURLToPath(new URL('../node_modules/', import.meta.url));
const tools = ['eslint', 'eslint-plugin-sonarjs', '@typescript-eslint/parser', 'typescript', 'dependency-cruiser', 'oxlint'];
const pins = shell.dependencies as Record<string, string>;

function bundledChecker() {
  try {
    return readFileSync(new URL('../../../examples/linked-task-list/jenzi-check.mjs', import.meta.url), 'utf8');
  } catch {
    throw new ToolInputError({ message: 'The bundled code checker is unavailable. Check the Jenzi installation and try again.' });
  }
}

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
  // jini-first: glue — a saved lockfile only decides whether Jenzi may add its managed package.json; nothing reads or checks it.
  return { [checkEntry]: bundledChecker(), ...(!files['package-lock.json'] && { 'package.json': managedManifest(pkg) }) };
}

export function withCodeChecks(files: Files): Files {
  return { ...files, ...codeCheckPatch(files) };
}

/** Only pinned tool packages are linked into an otherwise source-only, disposable directory. */
async function linkTools(cwd: string) {
  for (const name of [...tools, '@jini-ai/devops']) {
    const link = join(cwd, 'node_modules', name);
    await mkdir(dirname(link), { recursive: true });
    await symlink(join(toolchain, name), link, 'junction');
  }
}

function timedOut({ error, code }: BufferedCommandResult) {
  // The caller handles cancellation separately. A buffer overflow can also kill the child.
  return error && 'killed' in error && error.killed === true && code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
}

const childExit = ({ code, error }: BufferedCommandResult) =>
  describeChildExit({ exitCode: typeof code === 'number' ? code : undefined, signal: error?.signal });

/** The code an exported web app's own check:generated step would read, or nothing when it has no such step. */
function exportedWebFiles({ platform, files }: WorkspaceSource, code: Files): Files {
  const faces = appFaces(platform, files);
  if (!hasReactWeb({ platform, faces })) return {};
  const layout = sourceLayout(Object.keys(files));
  return Object.fromEntries(Object.entries(code).filter(([path]) => inSourceRoots('react', layout, path) ||
    !faces.mobile && path.startsWith('server/') && isProjectModule(path)));
}

/** Once the app's own check passes, add what only the exported step reports. The steps share most rules. */
function withExportFindings(app: BufferedCommandResult, exported: BufferedCommandResult): BufferedCommandResult {
  if (exported.ok || !app.ok) return app;
  const reported = exported.stdout.split('\n').filter(line => / error \S+$/.test(line));
  const stdout = app.stdout.replace(/\nCode checks passed · [1-9]\d* source files\.\s*$/, '');
  // Without a finding the step broke. Its exit says why.
  return { ...exported, stdout: [stdout, ...reported].join('\n') };
}

export function checkResult(result: BufferedCommandResult, revision: string, warnings: string[] = []) {
  const { stdout } = result;
  const local = /^Local type check · no dependency types$/m.test(stdout);
  const passed = /\nCode checks passed · [1-9]\d* source files\.$/.test(stdout);
  const incomplete = stdout.includes('Local type check incomplete.');
  const ok = result.ok && local && passed && !incomplete;
  let detail = stdout;
  if (timedOut(result)) detail = 'Code checks incomplete. The checker exceeded the 45-second time limit.\n' + stdout;
  else if (!ok && !incomplete && !stdout.includes(' error ')) {
    detail = 'Code checks could not finish. The checker ' + childExit(result) + '. Check the Jenzi tool installation and try again.\n' + stdout;
  }
  detail = [...warnings, detail].join('\n');
  const shown = detail.length > 8000 ? detail.slice(0, 8000) + '\n[Cut here. The rest is not shown.]' : detail;
  const output = redactSecretShapes({ text: shown, policy: {} }).text;
  return { ok, revision, output };
}

export async function checkAppCode({ id, source, read, signal }: {
  id: string; source: WorkspaceSource; signal: AbortSignal;
  read: (id: string, signal: AbortSignal) => Promise<WorkspaceSource>;
}) {
  const revision = source.revision.revisionId;
  // A new React or Expo workspace provisions its checker on the first source save.
  if (!Object.keys(source.files).length) return { ok: false, revision, output: 'Save some source code first.' };
  if (!Object.hasOwn(source.files, checkEntry)) return { ok: false, revision, output: 'Choose Add code checks in the workspace first.' };
  const trusted = bundledChecker();
  if (!knownChecker(source.files[checkEntry]!, trusted)) return { ok: false, revision, output: 'The saved checker differs from the Jenzi version. Review it before continuing.' };
  const files = Object.fromEntries(Object.entries(source.files).filter(([path]) => isEditableSourcePath(path) && /\.(?:[cm]?[jt]s|[jt]sx)$/i.test(path)));
  if (!Object.keys(files).length) return { ok: false, revision, output: 'Save some source code first.' };
  const exported = exportedWebFiles(source, files);
  const run = (code: Files, entry: string, text: string, args: string[] = []) =>
    withAppTaskStage({ files: { ...code, [entry]: text }, signal }, async cwd => {
      await linkTools(cwd);
      signal.throwIfAborted();
      return execFileBuffered(process.execPath, ['--max-old-space-size=512', entry, ...args],
        { cwd, env: sanitizedAppEnv(cwd), signal, timeout: 45_000, killSignal: 'SIGKILL', maxBuffer: 128_000 });
    });
  // Never start the app's script, import its config, or run an install. Even the entry bytes come from Jenzi.
  // Legacy src/ alone cannot distinguish phone and web. Face-specific roots identify themselves.
  const platform = source.platform === 'expo' || source.platform === 'react' ? ['--platform=' + source.platform] : [];
  const [appRun, exportRun] = await Promise.all([run(files, checkEntry, trusted, platform),
    Object.keys(exported).length ? run(exported, generatedCheckPath, generatedChecker) : undefined]);
  const result = exportRun ? withExportFindings(appRun, exportRun) : appRun;
  signal.throwIfAborted();
  const latest = await read(id, signal);
  if (latest.revision.generation !== source.revision.generation || latest.revision.revisionId !== revision) {
    throw new ToolInputError({ message: 'Source changed during code checks. Run them again on the current revision.' });
  }
  const warnings = source.platform === 'expo' || source.platform === 'linked'
    ? phoneScreenWarnings(files, source.platform === 'expo') : [];
  return checkResult(result, revision, warnings);
}
