import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { phoneStartCause, phoneStartStep, runPhonePreview } from '../src/server/expo-phone-lan.ts';

// The QR needs a private address; the bundle checks themselves run over loopback.
vi.mock('node:os', async original => ({ ...await original<typeof import('node:os')>(),
  networkInterfaces: () => ({
    utun0: [{ address: '10.0.0.1', family: 'IPv4', internal: false }],
    en0: [{ address: '10.0.0.2', family: 'IPv4', internal: false }] }) }));

const fakeExpoCli = String.raw`
import { createServer } from 'node:http';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
createServer((req, res) => {
  if (req.url === '/crash') process.exit(3);
  if (req.url === '/status') return res.end('packager-status:running');
  if (req.url === '/') return res.end(JSON.stringify({ launchAsset: { url: 'http://10.0.0.2/index.bundle?platform=x' } }));
  res.end('__d(function(){});');
}).listen(port, '0.0.0.0');
`;

it('reports why Expo stopped after the QR was shared', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'jenzi-metro-exit-'));
  const cli = join(cwd, 'fake-expo-cli.mjs');
  await writeFile(cli, fakeExpoCli);
  const controller = new AbortController();
  let metroPort = 0;
  let shared!: () => void;
  const qr = new Promise<void>(resolve => { shared = resolve; });
  const run = runPhonePreview({
    signal: controller.signal, hostLogin: () => undefined, send: () => shared(),
    listenTcp: (server, port, host) => new Promise<void>((resolve, reject) => { server.once('error', reject).listen(port, host, () => resolve()); }),
    portPlan: { async bind(_role, { start, stop }) {
      const probe = createServer();
      await new Promise<void>(resolve => probe.listen(0, '127.0.0.1', resolve));
      metroPort = (probe.address() as { port: number }).port;
      await new Promise(resolve => probe.close(resolve));
      const value = await start(metroPort);
      return { port: metroPort, value, async stop() { await stop(value); } };
    } },
    stage: async () => ({ cwd, cli }),
  });
  try {
    await Promise.race([qr, run]);
    await fetch(`http://127.0.0.1:${metroPort}/crash`).catch(() => undefined);
    const error = await run.then(() => undefined, (failure: unknown) => failure) as Error;
    expect(error?.message).toMatch(/phone preview stopped.*Expo exited with code 3/);
    expect(phoneStartCause(error)).toBe('Expo exited with code 3 after the QR was shared.');
    expect(phoneStartStep(error)).toContain('PHONE_METRO_STOPPED');
  } finally {
    controller.abort();
    await run.catch(() => undefined);
    await rm(cwd, { recursive: true, force: true });
  }
}, 30_000);
