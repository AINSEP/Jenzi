import assert from 'node:assert/strict';
import { lstatSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const maxLeaseAgeMs = 5 * 60_000;
const futureSkewMs = 60_000;

const hold = (message, code = 'SUBQ_LEASE_INVALID') => new Error('HOLD: ' + code + ': ' + message);
const defaultAlive = pid => {
  try { process.kill(pid, 0); return true; }
  catch { return false; }
};

/**
 * The exact app string the coordinator passes to `subq_lock_acquire`.
 * The helper replaces spaces with underscores, so keep this value space-free.
 */
export function canonicalLeaseApp({ scenario, id, model }) {
  return ['jenzi-eval', scenario, id, model.replaceAll('/', '_')].join(':');
}

/**
 * Parse the helper's atomic info record: `"pid app start_epoch"`.
 * Any other shape is rejected rather than guessed.
 */
export function parseLockInfo(text) {
  const fields = String(text ?? '').trim().split(/\s+/);
  assert.equal(fields.length, 3, hold('the SubQ info file is not "pid app start_epoch"'));
  const [pid, app, epoch] = fields;
  assert.ok(/^\d+$/.test(pid) && Number(pid) > 0, hold('the SubQ info owner PID is invalid'));
  assert.ok(app, hold('the SubQ info app is empty'));
  assert.ok(/^\d+$/.test(epoch) && Number(epoch) > 0, hold('the SubQ info start time is invalid'));
  return { pid: Number(pid), app, startedAt: Number(epoch) };
}

/**
 * Verify the machine-wide lease the coordinator's wrapper acquired by
 * sourcing the original `subq-lock.sh`.
 *
 * This only reads the helper's own artifacts. It never mkdirs a lock, writes a
 * ticket, waits in the queue or releases the lease. The steward grant is owned
 * by the coordinator's existing authority and is deliberately not accepted
 * from a caller-supplied file or anonymous environment value.
 *
 * @param {{ env?: Record<string, string | undefined>, ppid?: number, now?: number, clock?: () => number,
 *   expectedApp: string, readFile?: (path: string) => string,
 *   lstat?: (path: string) => { isDirectory: () => boolean, isSymbolicLink: () => boolean, dev: number, ino: number },
 *   alive?: (pid: number) => boolean }} input
 * @returns {{ pid: number, app: string, startedAt: number, lockDir: string, revalidate: () => object }}
 * @throws {Error} with a `HOLD:` reason when ownership, freshness or case binding is unproven
 */
export function verifyCanonicalLease({ env = process.env, ppid = process.ppid, now = Date.now(), clock = Date.now, expectedApp,
  readFile = path => readFileSync(path, 'utf8'), lstat = lstatSync, alive = defaultAlive }) {
  const lockDir = env.SUBQ_LOCK_DIR;
  assert.ok(lockDir?.startsWith('/'), hold('SUBQ_LOCK_DIR is missing or relative; source the canonical helper in the wrapper'));
  assert.equal(basename(lockDir), '.subq-lock', hold('SUBQ_LOCK_DIR is not the helper’s canonical .subq-lock path'));
  if (env.JENZI_EVAL_PROFILE_ROOT) {
    assert.ok(!lockDir.startsWith(env.JENZI_EVAL_PROFILE_ROOT + '/'),
      hold('the SubQ lock cannot live inside the disposable eval profile'));
  }

  function observe(atNow = now) {
    const info = lstat(lockDir);
    assert.ok(info.isDirectory() && !info.isSymbolicLink(), hold('the SubQ lock path is not a real directory'));
    const owner = parseLockInfo(readFile(join(lockDir, 'info')));
    assert.equal(owner.pid, ppid, hold('the SubQ lock owner is not this process’s coordinator wrapper'));
    assert.equal(owner.app, expectedApp, hold('the SubQ lock is not bound to this exact eval case'));
    assert.ok(alive(owner.pid), hold('the SubQ lock owner is no longer running'));
    const at = owner.startedAt * 1000;
    assert.ok(at <= atNow + futureSkewMs, hold('the SubQ lock start is in the future'));
    assert.ok(atNow - at <= maxLeaseAgeMs, hold('the SubQ lock is stale; reacquire under the coordinator’s authority'));
    return { identity: { device: info.dev, inode: info.ino }, lease: { ...owner, lockDir } };
  }

  const observed = observe();
  return { ...observed.lease, revalidate() {
    const current = observe(clock());
    if (current.lease.startedAt !== observed.lease.startedAt ||
        current.identity.device !== observed.identity.device || current.identity.inode !== observed.identity.inode) {
      throw hold('The coordinator lease changed during preparation.', 'SUBQ_LEASE_CHANGED');
    }
    return current.lease;
  } };
}
