// jini-first: glue — how Jenzi runs npm for its own Expo copies: a clean profile, and a cache that lives and dies with one install
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { execFileBuffered } from '@jini-ai/platform/shell';
import { expoInstallEnv, expoRegistry } from './expo-cache.ts';

/** npm could not reach the registry, as opposed to refusing the packages. */
const unreachable = /\b(?:EAI_AGAIN|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTCACHED|ERR_SOCKET_TIMEOUT)\b/;

export class ExpoNpmError extends Error {
  readonly offline: boolean;
  constructor(detail: string, offline: boolean, cause: unknown) {
    super(detail, { cause });
    this.offline = offline;
  }
}

/** Runs one npm install in `cwd`, a staging folder. Its cache is removed before this returns or throws. */
export async function runExpoNpm(cwd: string, args: readonly string[], { signal, timeout }: { signal: AbortSignal; timeout: number }) {
  const cache = join(cwd, '.npm-cache');
  try {
    const result = await execFileBuffered('npm', [...args, '--registry', expoRegistry, '--ignore-scripts', '--no-audit', '--no-fund',
      '--cache', cache], { cwd, env: expoInstallEnv(cwd), signal, timeout });
    signal.throwIfAborted();
    if (result.ok) return;
    const cause = { code: result.code, exitCode: result.code, signal: result.error?.signal };
    // npm names a log file that goes away with its cache.
    const output = result.stderr.split('\n').filter(line => !/complete log of this run|_logs/.test(line)).join('\n').trim();
    const detail = result.error?.code === 'ENOENT' ? 'Install Node.js with npm and make npm available on PATH.'
      : output.slice(-1000) || result.error?.message || 'npm gave no reason.';
    throw new ExpoNpmError(detail, unreachable.test(result.stderr), cause);
  } finally { await rm(cache, { recursive: true, force: true }); }
}
