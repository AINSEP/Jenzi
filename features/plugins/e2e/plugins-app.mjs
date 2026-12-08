import { cp, copyFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { actionFixture } from '../../../apps/shell/e2e/action-fixture.mjs';

const require = createRequire(new URL('../../../apps/shell/package.json', import.meta.url));

export async function openPluginsApp(t, { outsideRepoAgent = true } = {}) {
  const scratchRoot = process.env.JENZI_TEST_SCRATCH_ROOT;
  if (!scratchRoot || !/^546[0-9]$/.test(process.env.JENZI_PORT ?? '') || process.env.JENZI_PORT_RANGE !== '5460-5469') {
    throw new Error('Set the repo-local scratch root and private 5460–5469 port range.');
  }
  const app = await actionFixture(t, { scratchRoot, sandbox: true, outsideRepoAgent,
    shellOptions: { pluginSurfaceHandlers: id => id === 'probe-widget' ? { ping: async () => 'pong' } : {} } });
  const path = join(dirname(app.profile), 'probe-widget');
  await cp(new URL('./fixtures/probe-widget/', import.meta.url), path, { recursive: true });
  const client = join(dirname(require.resolve('@jini-ai/agent-plugins/admin-surfaces')), 'surface-client.js');
  await copyFile(client, join(path, 'ui', 'surface-client.js'));
  return { ...app, folder: path };
}
