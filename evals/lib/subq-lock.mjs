import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const ownerFile = 'owner.json';

/**
 * Identify a steward grant without retaining its contents.
 * Only the identity is compared, so a revalidation can prove the grant did
 * not change while never persisting or printing the grant itself.
 */
export function stewardSlotIdentity({ content, mtimeMs }) {
  return createHash('sha256').update(String(content)).update(':' + String(mtimeMs)).digest('hex');
}

/** Read the steward's slot grant and reduce it to an opaque identity. */
export async function readStewardSlot(path) {
  assert.ok(path, 'Set JENZI_EVAL_SUBQ_SLOT to the steward-granted slot file before a live OpenCode run.');
  try {
    const [content, info] = await Promise.all([readFile(path, 'utf8'), stat(path)]);
    return { id: stewardSlotIdentity({ content, mtimeMs: info.mtimeMs }) };
  } catch (error) {
    if (error?.code === 'ENOENT') throw new Error('No steward slot grant at ' + path + '. Ask the steward for the current slot.');
    throw error;
  }
}

/**
 * Take the shared machine-wide SubQ lock with an atomic mkdir.
 * A held lock is never stolen or waited on silently. The returned release is
 * idempotent and removes the directory only while this process still owns it.
 */
export async function acquireSubqLock({ lockDir, owner = 'jenzi-eval', now = Date.now } = {}) {
  assert.ok(lockDir, 'Set JENZI_EVAL_SUBQ_LOCK_DIR to the shared SubQ lock directory.');
  const token = randomUUID();
  try { await mkdir(lockDir); }
  catch (error) {
    if (error?.code === 'EEXIST') throw new Error('The shared SubQ lock is held at ' + lockDir + '. Wait for the current holder to finish.');
    throw error;
  }
  try {
    await writeFile(join(lockDir, ownerFile), JSON.stringify({ token, owner, pid: process.pid, at: now() }), { mode: 0o600 });
  } catch (error) {
    // Never leave a lock directory that no holder can identify or release.
    await rm(lockDir, { recursive: true, force: true });
    throw error;
  }
  let released = false;
  function owned() {
    try { return JSON.parse(readFileSync(join(lockDir, ownerFile), 'utf8')).token === token; }
    catch { return false; }
  }
  // A watchdog exit can skip async cleanup. This synchronous backstop still
  // runs after the caller's native process teardown and removes only our lock.
  const onExit = () => { if (owned()) rmSync(lockDir, { recursive: true, force: true }); };
  process.once('exit', onExit);
  return {
    token,
    held: () => !released && owned(),
    async release() {
      if (released) return;
      released = true;
      process.removeListener('exit', onExit);
      if (owned()) await rm(lockDir, { recursive: true, force: true });
    },
  };
}

/**
 * Hold the steward slot and the shared SubQ lock for one live OpenCode run.
 * The slot is an external grant: this code proves it is present and unchanged,
 * never that the steward granted it. Call `revalidate` after any wait.
 */
export async function acquireEvalAdmission({ env = process.env, owner = 'jenzi-eval' } = {}) {
  const slotPath = env.JENZI_EVAL_SUBQ_SLOT;
  const slot = await readStewardSlot(slotPath);
  const lock = await acquireSubqLock({ lockDir: env.JENZI_EVAL_SUBQ_LOCK_DIR, owner });
  return {
    async revalidate() {
      const current = await readStewardSlot(slotPath);
      assert.equal(current.id, slot.id, 'The steward slot changed while waiting. Ask the steward for a new grant.');
      assert.ok(lock.held(), 'The shared SubQ lock is no longer held.');
    },
    release: () => lock.release(),
  };
}
