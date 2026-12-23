import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createExpoPreview } from '../src/server/expo-preview.ts';

const { promotion } = vi.hoisted(() => ({ promotion: { fail: true } }));
vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, async rename(from: string, to: string) {
    if (promotion.fail && from === to + '.next') throw new Error('Fixture could not activate the staged SDK.');
    return fs.rename(from, to);
  } };
});

vi.mock('@jini-ai/platform/shell', async importOriginal => ({
  ...await importOriginal<typeof import('@jini-ai/platform/shell')>(),
  async execFileBuffered(_command: string, _args: string[], { cwd }: { cwd: string }) {
    const { dependencies } = JSON.parse(await readFile(join(cwd, 'package.json'), 'utf8'));
    for (const name of Object.keys(dependencies)) {
      const dir = join(cwd, 'node_modules', name);
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, 'package.json'), '{}');
    }
    const expo = join(cwd, 'node_modules/expo');
    await mkdir(join(expo, 'bin'), { recursive: true });
    await writeFile(join(expo, 'bin/cli'), 'new SDK');
    await writeFile(join(expo, 'bundledNativeModules.json'), '{"expo-audio":"1.0.0"}');
    return { ok: true, stdout: '', stderr: '' };
  },
}));

it.each(['expo', 'linked'] as const)('restores the %s SDK when activation fails, then replaces it on retry', async kind => {
  const root = await mkdtemp(join(tmpdir(), 'jenzi-sdk-'));
  const template = join(root, 'template');
  const version = '1.0.0';
  const sdk = join(root, 'expo', (kind === 'linked' ? 'linked-sdk-' : 'sdk-') + version);
  await mkdir(template);
  await mkdir(sdk, { recursive: true });
  await writeFile(join(template, 'package.json'), JSON.stringify({ dependencies: { expo: version } }));
  await writeFile(join(template, 'package-lock.json'), '{}');
  await writeFile(join(sdk, '.installed'), '');
  await writeFile(join(sdk, 'old-copy'), 'previous SDK');
  const unused = async () => { throw new Error('Unexpected preview operation'); };
  const preview = createExpoPreview(root, 'http://localhost', { bind: unused },
    { expoAppFiles: {}, expoFacesFiles: {}, expoDependencies: { expo: version } },
    { linkedTemplate: template, linkedWebModules: '', linkedBoard: { initialBoard: { tasks: [] }, maxTitleLength: 80,
      reduceBoard: ({ board }) => board }, listenTcp: unused, runPhone: unused, serveStatic: unused,
      enableStaticPreviewStorage: html => html, previewErrorScript: '', isAppId: () => true });
  try {
    promotion.fail = true;
    const first = preview.expoDownload.start(kind, 'app', () => {});
    await first.done;
    expect(first.error).toContain('could not activate the staged SDK');
    expect(await readFile(join(sdk, 'old-copy'), 'utf8')).toBe('previous SDK');

    promotion.fail = false;
    await preview.expoDownload.start(kind, 'app', () => {}).done;
    expect(await preview.expoDownload.status(kind)).toEqual({ state: 'installed' });
    expect(await readFile(join(sdk, 'node_modules/expo/bin/cli'), 'utf8')).toBe('new SDK');
    expect((await readdir(join(root, 'expo'))).filter(name => name.startsWith(basename(sdk)))).toEqual([basename(sdk)]);
  } finally {
    await preview.close();
    await rm(root, { recursive: true, force: true });
  }
});
