// jini-first: glue — identify the Jenzi build from its package stamp or source checkout.
import { execFileSync } from 'node:child_process';
import manifest from '../../package.json' with { type: 'json' };

export function buildCommit() {
  const stamp = (manifest as { buildCommit?: string }).buildCommit;
  if (stamp && /^[a-f0-9]{40}$/i.test(stamp)) return stamp;
  try {
    return execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
      cwd: import.meta.dirname, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 1000,
    }).trim();
  } catch {
    return undefined;
  }
}
