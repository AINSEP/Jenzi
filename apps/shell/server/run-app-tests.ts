import { realpath, symlink } from 'node:fs/promises';
import { delimiter, dirname, join } from 'node:path';
import { redactSecrets } from '@jini-ai/core';
import { execFileBuffered } from '@jini-ai/platform/shell';
import type { AppTestOutcome, Files } from '../src/shared/contracts.ts';
import { sanitizedAppEnv, withAppTaskStage } from './app-task-stage.ts';

type Runner = { script: string };

// npm init writes this placeholder. It is not a test command.
const npmPlaceholder = /^echo "Error: no test specified" && exit 1$/;

/**
 * The app's own scripts.test, run the normal way with `npm test` after the owner sees it on the review card
 * (owner 2026-12-16: no hand list of runners).
 */
export function appTestRunner(files: Files): Runner | undefined {
  try {
    const script = JSON.parse(files['package.json'])?.scripts?.test;
    if (typeof script === 'string' && script.trim() && !npmPlaceholder.test(script.trim())) return { script };
  } catch { /* Missing or malformed package.json has no test script. */ }
}

/** The app's installed packages: its own node_modules, or the deps/ folder Jenzi installs approved packages into. */
async function dependencies(root: string) {
  const source = await realpath(root);
  for (const dir of [join(source, 'node_modules'), join(dirname(source), 'deps', 'node_modules')]) {
    if (await realpath(dir).catch(() => '') === dir) return dir;
  }
}

type Input = { runner: Runner; tests: string[]; files: Files; signal: AbortSignal; root: string };

/**
 * Run `npm test` in a temporary copy, with the owner's secrets left out of the environment. The owner approved this
 * exact script; pre/post hooks they did not see are skipped (--ignore-scripts only skips those for `npm test`).
 * Passing means npm's exit code is 0, as in any terminal or CI.
 */
export async function runAppTests({ files, signal, root }: Input): Promise<AppTestOutcome> {
  return withAppTaskStage<AppTestOutcome>({ files, signal }, async cwd => {
    const deps = await dependencies(root);
    if (deps) await symlink(deps, join(cwd, 'node_modules'), 'dir');
    // npm and the script's own commands need a PATH; it carries no secrets. Jenzi's Node comes first.
    const path = [dirname(process.execPath), process.env.PATH ?? ''].filter(Boolean).join(delimiter);
    const result = await execFileBuffered(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['test', '--ignore-scripts', '--no-update-notifier', '--no-fund', '--no-audit'], {
      cwd, env: { ...sanitizedAppEnv(cwd), PATH: path }, signal, timeout: 300_000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024,
    });
    signal.throwIfAborted();
    if (result.ok) return { status: 'passed', message: 'Tests passed' };
    const detail = redactSecrets({ input: (result.stderr + '\n' + result.stdout).trim().replaceAll(cwd, '<app>').replaceAll(dirname(root), '<project>') }).slice(-900);
    return { status: 'failed', message: 'Tests failed. ' + (detail || 'The runner stopped or exceeded its time or output limit.') };
  });
}
