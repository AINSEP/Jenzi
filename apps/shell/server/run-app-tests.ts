import { realpath, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { redactSecrets } from '@jini-ai/core';
import { execFileBuffered } from '@jini-ai/platform/shell';
import type { AppTestOutcome, Files } from '../src/shared/contracts.ts';
import { appNpmEnv, withAppTaskStage } from './app-task-stage.ts';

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
    const windows = process.platform === 'win32';
    const args = ['test', '--ignore-scripts', '--no-update-notifier', '--no-fund', '--no-audit'];
    // npm resolves sh through PATH, which can omit system bins in a desktop launch.
    if (!windows) args.push('--script-shell=/bin/sh');
    const result = await execFileBuffered(windows ? 'npm.cmd' : 'npm', args, {
      cwd, env: appNpmEnv(cwd), signal, timeout: 300_000, killSignal: 'SIGKILL',
      // Not a product limit: past about 512 MB, Node cannot join the output into one string and the server would crash.
      maxBuffer: 256 * 1024 * 1024,
    });
    signal.throwIfAborted();
    if (result.ok) return { status: 'passed', message: 'Tests passed' };
    const output = (result.stderr + '\n' + result.stdout).trim() || result.error?.message || '';
    const detail = redactSecrets({ input: output.replaceAll(cwd, '<app>').replaceAll(dirname(root), '<project>') }).slice(-900);
    const endedBy = (result.error as (Error & { signal?: string | null }) | null)?.signal;
    const exit = endedBy ? 'signal ' + endedBy
          : typeof result.code === 'number' ? 'exit code ' + result.code
          : String(result.code).startsWith('ERR_') ? 'error ' + result.code : 'npm could not be started';
    return { status: 'failed', message: 'Tests failed (' + exit + '). ' + (detail || 'The runner stopped or exceeded its time or output limit.') };
  });
}
