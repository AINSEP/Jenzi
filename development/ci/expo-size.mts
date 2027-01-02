// Size gate for the Expo download. It installs what a first-time user of phone previews gets, with Jenzi's own code and
// the real npm registry, and fails above the limit below. It then repeats the install as an upgrade and fetches one
// add-on, and checks that no npm cache and no replaced SDK folder is left.
// This is a check for developers. It never limits what a user can install.
//
//   node development/ci/expo-size.mts [--base <commit>]   With --base it runs only when a file below changed since then.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createExpoPreview } from '../../features/preview/src/server/expo-preview.ts';
import { folderBytes } from '../../features/preview/src/server/expo-storage.ts';
import { expoAppFiles, expoDependencies, expoFacesFiles } from '../../apps/shell/server/starter.ts';

/**
 * The most the first download may hold: the phone SDK and the linked starter's packages together, in MB (1,000,000 bytes).
 * Measured 740 MB on Linux on 2027-01-02, plus about 20 percent. Raise it only when an Expo upgrade really needs the room.
 */
export const firstDownloadLimitMB = 890;

/** Everything that decides what the Expo install holds. */
const affectsInstall = [
  /^features\/preview\/src\/server\/(?:expo-[\w-]+|linked|phone-bridge-client)\.ts$/, /^features\/preview\/src\/server\/assets\/expo\//,
  /^features\/preview\/package\.json$/, /^apps\/shell\/server\/starter\.ts$/,
  /^examples\/linked-task-list\/package(?:-lock)?\.json$/, /^development\/ci\/expo-size\.mts$/, /^\.github\/workflows\/ci\.yml$/,
];

const mb = (bytes: number) => Math.round(bytes / 1e6);

/** Package folders of one node_modules, scoped ones included. */
async function packages(modules: string) {
  const names = (await readdir(modules, { withFileTypes: true })).filter(entry => entry.isDirectory()).map(entry => entry.name);
  return (await Promise.all(names.map(async name => name.startsWith('@')
    ? (await readdir(join(modules, name))).map(part => name + '/' + part) : [name]))).flat();
}

async function printLargest(work: string, folders: readonly string[]) {
  const rows: { name: string; bytes: number }[] = [];
  for (const folder of folders) {
    const modules = join(work, folder, 'node_modules');
    for (const name of await packages(modules)) rows.push({ name: folder + '  ' + name, bytes: await folderBytes(join(modules, name)) });
  }
  console.log('Largest packages:');
  for (const { name, bytes } of rows.sort((a, b) => b.bytes - a.bytes).slice(0, 25)) console.log(String(mb(bytes)).padStart(6) + ' MB  ' + name);
}

async function main() {
  const { values: { base } } = parseArgs({ options: { base: { type: 'string' } } });
  const repo = fileURLToPath(new URL('../../', import.meta.url));
  if (base) {
    const changed = execFileSync('git', ['diff', '--name-only', base + '...HEAD'], { cwd: repo, encoding: 'utf8' }).split('\n').filter(Boolean);
    const reasons = changed.filter(path => affectsInstall.some(rule => rule.test(path)));
    if (!reasons.length) { console.log('No file that decides the Expo install changed. Nothing to measure.'); return; }
    console.log('Measuring because these changed: ' + reasons.join(', '));
  }

  const root = await realpath(await mkdtemp(join(tmpdir(), 'jenzi-expo-size-')));
  const work = join(root, 'data', 'expo');
  const template = join(root, 'starter');
  const problems: string[] = [];
  const unused = () => { throw new Error('The size gate opens no preview.'); };
  // A checkout with the starter's packages installed would count as installed, so the gate gives Jenzi its two manifests only.
  await mkdir(template);
  for (const name of ['package.json', 'package-lock.json']) await cp(join(repo, 'examples/linked-task-list', name), join(template, name));
  const expo = createExpoPreview(join(root, 'data'), 'http://127.0.0.1:1', { bind: unused }, { expoAppFiles, expoFacesFiles, expoDependencies }, {
    linkedTemplate: template, linkedWebModules: template, listenTcp: unused, runPhone: unused, serveStatic: unused,
    enableStaticPreviewStorage: html => html, previewErrorScript: '', isAppId: () => false,
    linkedBoard: { initialBoard: { tasks: [] }, maxTitleLength: 1, reduceBoard: unused },
    reporter: { record({ error, step }) { problems.push(`${step}: ${(error as Error).message}`); return { errorId: '' }; } },
  });
  async function download(when: string) {
    const began = Date.now();
    const started = expo.expoDownload.start('linked', 'size-gate', () => {});
    await started.done;
    if (started.error) throw new Error(`The Expo download failed ${when}: ${started.error}`);
    await expo.tidy.run();
    console.log(`Installed ${when} in ${Math.round((Date.now() - began) / 1000)} s.`);
  }
  /** Exactly one copy of each SDK, and no npm cache anywhere Jenzi puts one. */
  async function checkFolders(when: string) {
    const names = (await readdir(work)).filter(name => !name.endsWith('.lock') && !name.endsWith('.current'));
    const sdks = names.filter(name => name.startsWith('sdk-'));
    const extra = names.filter(name => !sdks.includes(name) && name !== 'linked-sdk-' + expoDependencies.expo && name !== 'evicted');
    for (const name of await readdir(join(work, 'evicted')).catch(() => [])) extra.push('evicted/' + name);
    for (const name of names) if ((await readdir(join(work, name))).includes('.npm-cache')) extra.push(name + '/.npm-cache');
    if (sdks.length !== 1) problems.push(`There are ${sdks.length} SDK copies ${when}: ${sdks.join(', ')}`);
    if (extra.length) problems.push(`Left over ${when}: ${extra.join(', ')}`);
  }

  try {
    await download('for a first-time user');
    await checkFolders('after the first install');
    const folders = ['sdk-' + expoDependencies.expo, 'linked-sdk-' + expoDependencies.expo];
    const sizes = await Promise.all(folders.map(folder => folderBytes(join(work, folder))));
    const total = mb(sizes.reduce((sum, bytes) => sum + bytes, 0));
    folders.forEach((folder, index) => { console.log(`${folder}: ${mb(sizes[index]!)} MB`); });
    console.log(`First download: ${total} MB. Limit: ${firstDownloadLimitMB} MB.`);
    if (total > firstDownloadLimitMB) {
      problems.push(`The first Expo download is ${total} MB, above the limit of ${firstDownloadLimitMB} MB (firstDownloadLimitMB in development/ci/expo-size.mts).`);
      await printLargest(work, folders);
    }

    // The same folders under an earlier version, with the shared npm cache that version kept.
    await rename(join(work, folders[0]!), join(work, 'sdk-1.0.0'));
    await rename(join(work, folders[1]!), join(work, 'linked-sdk-1.0.0'));
    await mkdir(join(work, 'npm-cache'));
    await writeFile(join(work, 'npm-cache', 'tarball'), '');
    await download('as an upgrade');
    await checkFolders('after an upgrade');

    await expo.addPackages(['expo-haptics']);
    await expo.tidy.run();
    await checkFolders('after an add-on');
  } finally {
    await expo.close();
    await rm(root, { recursive: true, force: true });
  }
  for (const problem of problems) console.error('::error title=Expo download size::' + problem);
  if (problems.length) process.exitCode = 1;
}

await main();
