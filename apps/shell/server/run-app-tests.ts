import { realpath, symlink } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { redactSecrets } from '@jini-ai/core';
import { execFileBuffered } from '@jini-ai/platform/shell';
import type { AppTestOutcome, Files } from '../src/shared/contracts.ts';
import { sanitizedAppEnv, withAppTaskStage } from './app-task-stage.ts';

type Runner = { kind: 'node' | 'vitest' | 'jest'; script: string };

// Interpret a tiny set of runner declarations. No shell, install, package manager, user flags or lifecycle hooks.
export function appTestRunner(files: Files): Runner | undefined {
  try {
    const manifest = JSON.parse(files['package.json']);
    const script = manifest?.scripts?.test;
    if (script === 'node --test') return { kind: 'node', script };
    const kind = script === 'vitest' || script === 'vitest run' ? 'vitest'
      : script === 'jest' || script === 'jest --runInBand' ? 'jest' : undefined;
    if (kind && typeof (manifest.devDependencies?.[kind] ?? manifest.dependencies?.[kind]) === 'string') return { kind, script };
  } catch { /* Missing or malformed package.json is an unsupported runner. */ }
}

async function dependencies(root: string, kind: Runner['kind']) {
  const source = await realpath(root);
  for (const dir of [join(source, 'node_modules'), join(dirname(source), 'deps', 'node_modules')]) {
    if (await realpath(dir).catch(() => '') !== dir) continue;
    if (kind === 'node') return { dir };
    const entry = kind === 'vitest' ? 'vitest/vitest.mjs' : 'jest/bin/jest.js';
    const cli = await realpath(join(dir, entry)).catch(() => '');
    if (cli.startsWith(dir + sep)) return { dir, cli };
  }
}

function passed(kind: Runner['kind'], stdout: string, tests: string[], cwd: string) {
  if (kind === 'node') {
    return /^# pass [1-9]\d*$/m.test(stdout) && ['fail', 'skipped', 'todo', 'cancelled']
      .every(key => stdout.includes('# ' + key + ' 0\n'));
  }
  try {
    const result = JSON.parse(stdout);
    const passedFiles = new Set(result.testResults.filter((row: { status: string }) => row.status === 'passed')
      .map((row: { name: string }) => resolve(cwd, row.name)));
    return result.success === true && result.numPassedTests > 0 && result.numTotalTests === result.numPassedTests &&
      tests.every(path => passedFiles.has(join(cwd, path)));
  } catch { return false; }
}

type Input = { runner: Runner; tests: string[]; files: Files; signal: AbortSignal; root: string };

/** Permissions limit accidental writes. Running app code still requires an explicit trust decision. */
export async function runAppTests({ runner: { kind }, tests, files, signal, root }: Input): Promise<AppTestOutcome> {
  return withAppTaskStage<AppTestOutcome>({ files, signal }, async cwd => {
    const deps = await dependencies(root, kind);
    if (kind !== 'node' && !deps?.cli) return { status: 'unsupported', message: 'Install ' + kind + ' in this app first. Jenzi did not install or run anything.' };
    const flags = ['--permission', '--allow-fs-read=' + cwd, '--max-old-space-size=512'];
    if (deps) {
      await symlink(deps.dir, join(cwd, 'node_modules'), 'dir');
      flags.push('--allow-fs-read=' + deps.dir);
    }
    const args = kind === 'node' ? ['--test', '--test-isolation=none', '--test-reporter=tap']
      : kind === 'vitest' ? ['--allow-worker', deps!.cli!, 'run', '--pool=threads', '--maxWorkers=1', '--no-file-parallelism', '--no-cache', '--reporter=json']
        : [deps!.cli!, '--runInBand', '--no-cache', '--json', '--runTestsByPath'];
    const result = await execFileBuffered(process.execPath, [...flags, ...args, ...tests.map(path => './' + path)], {
      cwd, env: sanitizedAppEnv(cwd), signal, timeout: 60_000, killSignal: 'SIGKILL', maxBuffer: 64 * 1024,
    });
    signal.throwIfAborted();
    if (result.ok && passed(kind, result.stdout, tests, cwd)) return { status: 'passed', message: 'Tests passed' };
    if (result.ok) return { status: 'failed', message: 'Test run incomplete. Check for skipped tests, excluded files or missing test results.' };
    const detail = redactSecrets({ input: (result.stderr || result.stdout).replaceAll(cwd, '<app>').replaceAll(dirname(root), '<project>') }).slice(-900);
    return { status: 'failed', message: 'Tests failed. ' + (detail || 'The runner stopped or exceeded its time or output limit.') };
  });
}
