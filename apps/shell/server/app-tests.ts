import { createHash, randomUUID } from 'node:crypto';
import { type AppTestOutcome, type AppTestReview, type WorkspaceSource } from '../src/shared/contracts.ts';
import { isAppTestPath, testPaths } from './app-test-layout.ts';
import { appTestRunner, runAppTests } from './run-app-tests.ts';

type Ports = {
  readSource: (id: string, signal: AbortSignal) => Promise<Pick<WorkspaceSource, 'revision' | 'files'>>;
  summary: (id: string) => Promise<{ name: string }>;
  root: (id: string) => Promise<string>;
  run?: typeof runAppTests;
};

/** The owner sees exactly the same saved files and command in the shell and in an app chat. */
export function createAppTests({ readSource, summary, root, run = runAppTests }: Ports) {
  const offers = new Map<string, { id: string; windowId: string; digest: string; expires: number }>();
  let busy = false;

  async function snapshot(id: string, signal: AbortSignal) {
    const { files, revision } = await readSource(id, signal);
    const tests = testPaths(files);
    const digest = createHash('sha256').update(JSON.stringify([id, revision.generation, revision.revisionId,
      Object.keys(files).sort().map(path => [path, files[path]])])).digest('hex');
    return { files, revision, tests, digest, runner: appTestRunner(files) };
  }

  async function review(id: string, signal: AbortSignal, windowId: string): Promise<AppTestOutcome | AppTestReview> {
    const { tests, runner, revision, digest, files } = await snapshot(id, signal);
    // The starter relies on discovery. A custom script can verify ordinary app files by any name.
    if (!tests.length && (!runner || runner.script.trim() === 'node --test'
      || !Object.keys(files).some(path => path !== 'package.json' && !isAppTestPath(path)))) {
      return { status: 'empty', message: 'No tests yet' };
    }
    if (!runner) return { status: 'unsupported', message: 'Tests found. Add a scripts.test command to package.json, for example node --test.' };
    const { name } = await summary(id);
    const token = randomUUID();
    for (const [key, offer] of offers) if (offer.expires <= Date.now()) offers.delete(key);
    if (offers.size >= 64) return { status: 'busy', message: 'Too many pending test reviews. Try again later.' };
    offers.set(token, { id, digest, windowId, expires: Date.now() + 120_000 });
    return { status: 'approval', token, tests, app: name, revision: revision.revisionId, script: runner.script };
  }

  // Cancellation and execution both consume a single review from its original app and window.
  function claim(id: string, token: string, windowId: string): { digest: string } | AppTestOutcome {
    const offer = offers.get(token);
    if (!offer || offer.id !== id || offer.windowId !== windowId) {
      return { status: 'invalid', message: 'This test review is no longer active in this window. Review again.' };
    }
    offers.delete(token);
    if (offer.expires <= Date.now()) return { status: 'expired', message: 'The test review expired. Review again.' };
    return offer;
  }

  function cancel(id: string, token: string, windowId: string): AppTestOutcome {
    const offer = claim(id, token, windowId);
    return 'status' in offer ? offer : { status: 'cancelled', message: 'Tests cancelled.' };
  }

  async function execute(id: string, token: string, signal: AbortSignal, windowId: string): Promise<AppTestOutcome> {
    const offer = claim(id, token, windowId);
    if ('status' in offer) return offer;
    if (busy) return { status: 'busy', message: 'Another app test run is still in progress. Review again when it finishes.' };
    busy = true;
    try {
      const { files, runner, tests, digest } = await snapshot(id, signal);
      if (!runner || digest !== offer.digest) return { status: 'stale', message: 'The saved app changed. Review again before running tests.' };
      return await run({ files, runner, tests, root: await root(id), signal });
    } finally { busy = false; }
  }

  return { review, execute, cancel };
}
