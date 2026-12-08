import { cp, copyFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { actionFixture } from './action-fixture.mjs';

const require = createRequire(import.meta.url);

export async function openPluginsApp(t, { outsideRepoAgent = process.env.JENZI_E2E_REPO_LOCAL !== '1' } = {}) {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  const range = process.env.JENZI_PORT_RANGE;
  const bounds = /^(\d+)-(\d+)$/.exec(range ?? '');
  const port = Number(process.env.JENZI_PORT);
  if (!scratchRoot || !bounds || !Number.isInteger(port) || port < Number(bounds[1]) || port > Number(bounds[2])) {
    throw new Error('Set a repo-local scratch root and a shell port in an explicit private port range.');
  }
  const app = await actionFixture(t, { scratchRoot, sandbox: true, outsideRepoAgent,
    shellOptions: { pluginSurfaceHandlers: id => id === 'probe-widget' ? { ping: async () => 'pong' } : {} } });
  const path = join(dirname(app.profile), 'probe-widget');
  await cp(new URL('./fixtures/probe-widget/', import.meta.url), path, { recursive: true });
  const client = join(dirname(require.resolve('@jini-ai/agent-plugins/admin-surfaces')), 'surface-client.js');
  await copyFile(client, join(path, 'ui', 'surface-client.js'));
  return { ...app, folder: path };
}
