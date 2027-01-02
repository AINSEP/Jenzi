import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PLUGIN_PACKAGE_FILE_LIMITS } from '@jini-ai/plugins/host/node';
import { createMemoryPluginRegistry, createPluginsService, createPluginTools, packageLimits, readPluginFolder } from '../index.ts';
import { preparePluginUpload } from '../upload.ts';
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

const reviewed: string[] = [];
/** The same plugin, installed by folder path and by folder picker. Each answers with its error code, or nothing. */
async function bothWays(pkg: ReturnType<typeof samplePackage>) {
  const dir = await folder(pkg);
  const tools = async () => createPluginTools({ service: await createPluginsService({ registry: createMemoryPluginRegistry() }), readPackage: readPluginFolder });
  const code = (error: { code?: string }) => error.code;
  const byPath = await (await tools()).installFolder({ path: dir }, async () => { reviewed.push(dir); }).then(() => undefined, code);
  const picked = Object.entries({ ...pkg.files, 'jenzi.plugin.json': pkg.manifestRaw }).map(([path, body]) =>
    Object.defineProperty(new File([body], path.split('/').at(-1)!), 'webkitRelativePath', { value: 'plugin/' + path }));
  const byPicker = await preparePluginUpload(picked)
    .then(async ({ upload }) => (await tools()).installUpload({ confirmed: true, upload })).then(() => undefined, code);
  return { byPath, byPicker };
}
const surface = (files: string[]) => ({ surfaces: [{ id: 'main', title: 'Hello', entry: 'ui/index.html', files, actions: [] }] });
const nine = Array.from({ length: 9 }, (_, index) => `ui/${index}.js`);
const filled = (length: number) => 'x'.repeat(length);

describe('a plugin folder follows the same rules by path and by picker', () => {
  it('installs an ordinary plugin, and one whose folder also holds many undeclared files', async () => {
    expect(await bothWays(samplePackage())).toEqual({ byPath: undefined, byPicker: undefined });
    const extra = Object.fromEntries(Array.from({ length: 250 }, (_, index) => [`z/notes-${index}.txt`, 'not declared']));
    expect(await bothWays(samplePackage({ files: extra }))).toEqual({ byPath: undefined, byPicker: undefined });
  });
  for (const [name, pkg, code] of [
    ['a hidden file', samplePackage({ manifest: surface(['ui/.hidden.js']), files: { 'ui/.hidden.js': 'x' } }), 'invalid-manifest'],
    ['a dependency folder', samplePackage({ manifest: surface(['node_modules/a/index.js']), files: { 'node_modules/a/index.js': 'x' } }), 'path-escape'],
    ['a binary file', samplePackage({ files: { 'ui/app.js': 'a\0b' } }), 'invalid-input'],
    ['a file over the size limit', samplePackage({ files: { 'ui/app.js': filled(packageLimits.maxFileBytes + 1) } }), 'install-failed'],
    ['files over the total limit', samplePackage({ manifest: surface(nine),
      files: Object.fromEntries(nine.map(path => [path, filled(packageLimits.maxFileBytes)])) }), 'install-failed'],
  ] as const) it(`refuses ${name} before asking the owner`, async () => {
    reviewed.length = 0;
    expect(await bothWays(pkg)).toEqual({ byPath: code, byPicker: code });
    expect(reviewed).toEqual([]);
  });
  it('keeps the limits Jini reads a folder with', () => {
    expect(PLUGIN_PACKAGE_FILE_LIMITS).toMatchObject(packageLimits);
  });
});
