import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createSqlitePluginRegistry } from '../index.ts';
import { samplePackage } from '../testing/index.ts';

const dirs: string[] = [];
afterAll(async () => { await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))); });

describe('Jini SQLite adapter specifics', () => {
  it('survives concurrent installs through separate connections', async () => {
    const dataDir = await mkdtemp(join(process.env.JENZI_TEST_TMP ?? tmpdir(), 'jenzi-plugins-'));
    dirs.push(dataDir);
    const a = await createSqlitePluginRegistry({ dataDir });
    const b = await createSqlitePluginRegistry({ dataDir });
    try {
      await Promise.all([a.install(samplePackage({ id: 'one-plugin' })), b.install(samplePackage({ id: 'two-plugin' }))]);
      expect((await a.list()).map(({ id, enabled }) => [id, enabled])).toEqual([['one-plugin', true], ['two-plugin', true]]);
    } finally { a.close(); b.close(); }
  });

  it('imports legacy activation once and never resurrects a removed plugin', async () => {
    const dataDir = await mkdtemp(join(process.env.JENZI_TEST_TMP ?? tmpdir(), 'jenzi-plugins-'));
    dirs.push(dataDir);
    const root = join(dataDir, 'plugins');
    const plugin = join(root, 'hello-widget');
    const pkg = samplePackage();
    await mkdir(plugin, { recursive: true });
    await writeFile(join(plugin, 'jenzi.plugin.json'), pkg.manifestRaw);
    await writeFile(join(root, 'registry.json'), JSON.stringify({ version: 1,
      plugins: { 'hello-widget': { enabled: true, installedAt: '2026-12-07T16:00:00.000Z' } } }));
    const a = await createSqlitePluginRegistry({ dataDir });
    try {
      expect(await a.get('hello-widget')).toMatchObject({ enabled: true });
      expect(await readdir(root)).toContain('registry.json.migrated');
      await a.setEnabled('hello-widget', false);
      await a.remove('hello-widget');
    } finally { a.close(); }
    const b = await createSqlitePluginRegistry({ dataDir });
    try { expect(await b.list()).toEqual([]); }
    finally { b.close(); }
  });

  it('starts with a damaged legacy registry, reports it and keeps the file', async () => {
    const dataDir = await mkdtemp(join(process.env.JENZI_TEST_TMP ?? tmpdir(), 'jenzi-plugins-'));
    dirs.push(dataDir);
    const file = join(dataDir, 'plugins', 'registry.json');
    await mkdir(join(dataDir, 'plugins'), { recursive: true });
    await writeFile(file, '{"version":1,"plugins":{');
    const errors: unknown[] = [];
    const registry = await createSqlitePluginRegistry({ dataDir, reportError: error => errors.push(error) });
    try {
      expect(await registry.list()).toEqual([]);
      expect(errors).toHaveLength(1);
      expect(await readFile(file, 'utf8')).toBe('{"version":1,"plugins":{');
    } finally { registry.close(); }
  });
});
