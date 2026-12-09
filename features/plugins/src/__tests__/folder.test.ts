import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { readPluginFolder } from '../index.ts';
import { samplePackage } from '../testing/index.ts';

const dirs: string[] = [];
afterAll(async () => { await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true }))); });

async function folder(pkg = samplePackage()): Promise<string> {
  const dir = await mkdtemp(join(process.env.JENZI_TEST_TMP ?? tmpdir(), 'jenzi-folder-'));
  dirs.push(dir);
  await writeFile(join(dir, 'jenzi.plugin.json'), pkg.manifestRaw);
  for (const [path, body] of Object.entries(pkg.files)) { await mkdir(join(dir, path, '..'), { recursive: true }); await writeFile(join(dir, path), body); }
  return dir;
}

describe('readPluginFolder', () => {
  it('reads the manifest and the declared files', async () => {
    const pkg = await readPluginFolder(await folder());
    expect(JSON.parse(pkg.manifestRaw).id).toBe('hello-widget');
    expect(Object.keys(pkg.files).sort()).toEqual(['ui/app.js', 'ui/index.html']);
  });
  it('rejects a folder with no manifest', async () => {
    const dir = await mkdtemp(join(process.env.JENZI_TEST_TMP ?? tmpdir(), 'jenzi-folder-'));
    dirs.push(dir);
    await expect(readPluginFolder(dir)).rejects.toMatchObject({ code: 'invalid-manifest' });
  });
  it('rejects a declared file that is a symlink out of the folder', async () => {
    const outside = await mkdtemp(join(process.env.JENZI_TEST_TMP ?? tmpdir(), 'jenzi-outside-'));
    dirs.push(outside);
    await writeFile(join(outside, 'secret.js'), 'steal');
    const dir = await folder(samplePackage({ files: { 'ui/app.js': 'x' } }));
    await rm(join(dir, 'ui/app.js'));
    await symlink(join(outside, 'secret.js'), join(dir, 'ui/app.js'));
    await expect(readPluginFolder(dir)).rejects.toMatchObject({ code: 'path-escape' });
  });
  it('rejects a missing declared file', async () => {
    const dir = await folder();
    await rm(join(dir, 'ui/app.js'));
    await expect(readPluginFolder(dir)).rejects.toMatchObject({ code: 'missing-file' });
  });
});
