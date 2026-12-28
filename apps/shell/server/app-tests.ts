import { type AppTestOutcome, type WorkspaceSource } from '../src/shared/contracts.ts';
import { isAppTestPath, testPaths } from './app-test-layout.ts';
import { appTestRunner, runAppTests } from './run-app-tests.ts';

type Ports = {
  readSource: (id: string, signal: AbortSignal) => Promise<Pick<WorkspaceSource, 'files'>>;
  root: (id: string) => Promise<string>;
  run?: typeof runAppTests;
};

/** The shell and an app chat run the same saved files and command, without an approval card (owner rule). */
export function createAppTests({ readSource, root, run = runAppTests }: Ports) {
  // Per app: each run works in its own temporary copy, so other apps never wait.
  const busy = new Set<string>();

  return async function testApp(id: string, signal: AbortSignal): Promise<AppTestOutcome> {
    const { files } = await readSource(id, signal);
    const tests = testPaths(files);
    const runner = appTestRunner(files);
    // The starter relies on discovery. A custom script can verify ordinary app files by any name.
    if (!tests.length && (!runner || runner.script.trim() === 'node --test'
      || !Object.keys(files).some(path => path !== 'package.json' && !isAppTestPath(path)))) {
      return { status: 'empty', message: 'No tests yet' };
    }
    if (!runner) return { status: 'unsupported', message: 'Tests found. Add a scripts.test command to package.json, for example node --test.' };
    if (busy.has(id)) return { status: 'busy', message: 'This app’s tests are already running. Try again when they finish.' };
    busy.add(id);
    try {
      return await run({ files, runner, tests, root: await root(id), signal });
    } finally { busy.delete(id); }
  };
}
