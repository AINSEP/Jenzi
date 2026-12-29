import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { expect, test } from 'vitest';
import { unsealDirs } from '../e2e/sealed-guidance.mjs';

// A fresh process: esbuild starts its service once, so this one may already hold a service of its own.
// It records the limit each esbuild service starts with, then the limit left for later child processes.
const probe = `
  import childProcess from 'node:child_process';
  import { createRequire, syncBuiltinESMExports } from 'node:module';
  const spawn = childProcess.spawn, services = [];
  childProcess.spawn = (command, args, options) => {
    if (args?.some(arg => arg.startsWith('--service='))) {
      services.push({ version: args.find(arg => arg.startsWith('--service=')).slice(10), limit: (options?.env ?? process.env).GOMEMLIMIT });
    }
    return spawn(command, args, options);
  };
  syncBuiltinESMExports();
  const [start, data] = process.argv.slice(1);
  const vite = createRequire(start).resolve('vite/package.json');
  const version = createRequire(vite)('esbuild').version;
  const { startShell } = await import(start);
  const shell = await startShell({ defaultDataDir: data, warmCliInventory: false });
  const after = process.env.GOMEMLIMIT ?? null;
  await shell.close();
  console.log('PROBE ' + JSON.stringify({ limits: services.filter(s => s.version === version).map(s => s.limit ?? null), after }));
  process.exit(0);
`;

async function freePort() {
  const server = createServer();
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function launch(limit?: string) {
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-esbuild-memory-'));
  try {
    const port = await freePort();
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: scratch, GOMEMLIMIT: limit,
      JENZI_PORT: String(port), JENZI_PORT_RANGE: `${port - 9}-${port}` };
    delete env.JENZI_SHELL_DATA_DIR;
    if (limit === undefined) delete env.GOMEMLIMIT;
    const start = new URL('../server/start.mjs', import.meta.url).href;
    const { stdout } = await promisify(execFile)(process.execPath,
      ['--input-type=module', '--eval', probe, start, join(scratch, 'profile')], { env, timeout: 90_000 });
    return JSON.parse(stdout.split('PROBE ')[1]!) as { limits: (string | null)[]; after: string | null };
  } finally {
    await unsealDirs({ root: scratch });
    await rm(scratch, { recursive: true, force: true });
  }
}

test('the dependency build runs with a memory limit that later app processes do not inherit', { timeout: 120_000 }, async () => {
  expect(await launch()).toEqual({ limits: ['600MiB'], after: null });
});

test('a memory limit the owner set is kept', { timeout: 120_000 }, async () => {
  expect(await launch('1GiB')).toEqual({ limits: ['1GiB'], after: '1GiB' });
});
