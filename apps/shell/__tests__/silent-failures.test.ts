import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createAgentPluginsService } from '@jenzi/agent-plugins';
import { createAppearance } from '@jenzi/appearance/server';
import { createSecrets } from '@jenzi/secrets/server';
import { createObservability } from '../server/composition/observability';
import { watchWorkspaceEvents } from '../server/workspace-events';

async function scratch(work: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-silent-'));
  try { await work(dir); } finally { await rm(dir, { recursive: true, force: true }); }
}
function recorder() {
  const rows: { step: string; error: Error }[] = [];
  return { rows, record: (input: unknown) => { rows.push(input as { step: string; error: Error }); return undefined as never; } };
}
const signal = () => new AbortController().signal;

test('the incident log keeps the reason behind a fixed-message failure, and none of its text', async () => {
  await scratch(async dir => {
    const observability = await createObservability(dir);
    try {
      const cause = new TypeError('private words', { cause: Object.assign(new Error('private path'), { code: 'ECONNREFUSED' }) });
      observability.reporter.record({ error: new Error('A request failed.', { cause }), step: 'Reach a vendor', operation: 'jenzi.shipping' });
      const rows = observability.source().read().entries;
      expect(rows.at(-1)).toMatchObject({ errorCode: 'ECONNREFUSED', errorType: 'TypeError' });
      expect(JSON.stringify(rows)).not.toContain('private');
    } finally { await observability.close(); }
  });
});

test('damaged appearance settings are recorded once without quoting the file', async () => {
  await scratch(async dir => {
    await writeFile(join(dir, 'appearance.json'), '{ private words');
    const reporter = recorder();
    const appearance = createAppearance(dir, reporter);
    await appearance.get(signal());
    await appearance.get(signal());
    expect(reporter.rows.map(row => row.step)).toEqual(['Read appearance settings']);
    expect(JSON.stringify(reporter.rows[0]!.error.cause)).not.toContain('private');
  });
});

test('a secret store that cannot be opened says why in the log', async () => {
  await scratch(async dir => {
    await writeFile(join(dir, 'secrets.json'), '{ private words');
    const reporter = recorder();
    const secrets = createSecrets(dir, { listProjectIds: async () => [], isId: (value): value is string => typeof value === 'string', reporter });
    await expect(secrets.list()).rejects.toThrow('could not open the secret store');
    await expect(secrets.list()).rejects.toThrow('could not open the secret store');
    expect(reporter.rows.map(row => row.step)).toEqual(['Open the secret store']);
    expect(reporter.rows[0]!.error.cause).toEqual({ name: 'SyntaxError', code: undefined });
  });
});

test('a plugin manifest that cannot be read is not reported as an invalid manifest', async () => {
  await scratch(async dir => {
    await mkdir(join(dir, 'plugin.json'));
    const service = createAgentPluginsService({ store: {} as never });
    await expect(service.installFolder(dir)).rejects.toMatchObject({ code: 'EISDIR' });
  });
});

const brokenId = '00000000-0000-4000-8000-00000000000a';
const goneId = '00000000-0000-4000-8000-00000000000b';
const subscription = (id: string) => ({ key: id, id, windowId: id, topic: 'local-server' });

test('a workspace subscription that fails records why, and a removed app stays quiet', async () => {
  const stop = new AbortController();
  const failures: unknown[] = [];
  const broken = Object.assign(new Error('disk'), { code: 'EACCES' });
  const work = watchWorkspaceEvents([subscription(brokenId), subscription(goneId)], stop.signal,
    async item => { throw item.key === brokenId ? broken : Object.assign(new Error('gone'), { code: 'ENOENT' }); },
    () => ({ send() {}, close: async () => {} }), error => failures.push(error));
  await new Promise(resolve => setImmediate(resolve));
  stop.abort();
  await work.catch(() => {});
  expect(failures).toEqual([broken]);
});
