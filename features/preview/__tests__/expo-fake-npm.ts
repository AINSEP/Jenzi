import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createExpoPreview } from '../src/server/expo-preview.ts';
import type { PhoneSdk } from '../src/server/expo-sdk.ts';

export type FakePackage = { dependencies?: Record<string, string>; peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional: boolean }>; version?: string; files?: string[]; nests?: string[] };

/**
 * An npm on PATH that installs from a folder of package descriptions, as the real one does: dependencies are added next
 * to the packages already there, unlisted ones are pruned, and downloads land in --cache. No network is possible.
 * `offline` makes every download fail the way npm does without internet. `hold` keeps a run waiting until it is removed.
 */
const npm = (root: string) => `#!${process.execPath}
const fs = require('node:fs'), path = require('node:path');
const root = ${JSON.stringify(root)}, args = process.argv.slice(2), cwd = process.cwd();
const registry = JSON.parse(fs.readFileSync(root + '/registry.json', 'utf8'));
const cache = args[args.indexOf('--cache') + 1];
const wanted = JSON.parse(fs.readFileSync('package.json', 'utf8')).dependencies || {};
fs.appendFileSync(root + '/npm-calls', JSON.stringify({ cwd, cache, args, wanted, pid: process.pid }) + '\\n');
fs.mkdirSync(cache, { recursive: true });
fs.writeFileSync(cache + '/tarball', 'x');
const wait = new Int32Array(new SharedArrayBuffer(4));
while (fs.existsSync(root + '/hold')) Atomics.wait(wait, 0, 0, 20);
if (!fs.existsSync(cache + '/tarball')) { console.error('npm error the cache was removed during the install'); process.exit(1); }
const modules = cwd + '/node_modules', keep = new Set(), nested = [];
function visit(name, parent) {
  const pkg = registry[name];
  if (!pkg) { console.error('npm error code E404\\nnpm error 404 ' + name); process.exit(1); }
  const dir = parent ? parent + '/node_modules/' + name : modules + '/' + name;
  if (parent) nested.push(path.relative(cwd, dir));
  else if (keep.has(name)) return;
  else keep.add(name);
  if (!fs.existsSync(dir + '/package.json')) {
    if (fs.existsSync(root + '/offline')) { console.error('npm error code ENOTFOUND\\nnpm error A complete log of this run can be found in: ' + cache + '/_logs/x.log'); process.exit(1); }
    fs.mkdirSync(dir, { recursive: true });
    for (const file of pkg.files || []) { fs.mkdirSync(path.dirname(dir + '/' + file), { recursive: true }); fs.writeFileSync(dir + '/' + file, file + ' of ' + name); }
    const { files, nests, ...manifest } = pkg;
    fs.writeFileSync(dir + '/package.json', JSON.stringify({ name, version: '1.0.0', ...manifest }));
  }
  for (const next of Object.keys(pkg.dependencies || {})) visit(next, (pkg.nests || []).includes(next) && !wanted[next] ? dir : undefined);
}
for (const name of Object.keys(wanted)) visit(name);
const tops = fs.existsSync(modules) ? fs.readdirSync(modules).flatMap(name => name.startsWith('@') ? fs.readdirSync(modules + '/' + name).map(part => name + '/' + part) : name.startsWith('.') ? [] : [name]) : [];
for (const name of tops) if (!keep.has(name)) fs.rmSync(modules + '/' + name, { recursive: true });
if (keep.has('expo')) {
  fs.mkdirSync(modules + '/expo/bin', { recursive: true });
  fs.writeFileSync(modules + '/expo/bin/cli', 'expo');
  fs.writeFileSync(modules + '/expo/bundledNativeModules.json', fs.readFileSync(root + '/catalog.json'));
}
fs.writeFileSync(modules + '/.package-lock.json', JSON.stringify({ packages: Object.fromEntries([...[...keep].map(name => 'node_modules/' + name), ...nested].map(name => [name, {}])) }));
`;

export async function fakeNpm(root: string, { registry, catalog }: { registry: Record<string, FakePackage>; catalog: Record<string, string> }) {
  const bin = join(root, 'bin');
  await mkdir(bin, { recursive: true });
  await writeFile(join(root, 'registry.json'), JSON.stringify(registry));
  await writeFile(join(root, 'catalog.json'), JSON.stringify(catalog));
  await writeFile(join(bin, 'npm'), npm(root));
  await chmod(join(bin, 'npm'), 0o700);
  return {
    bin,
    async calls(): Promise<{ cwd: string; cache: string; args: string[]; wanted: Record<string, string>; pid: number }[]> {
      const text = await readFile(join(root, 'npm-calls'), 'utf8').catch(() => '');
      return text.trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
    },
  };
}

/** An SDK copy that never changes, for previews that fetch nothing. */
export const fixedSdk = (modules: string): PhoneSdk => ({
  add: async () => {}, lacking: async () => [], claim: async (_signal, record) => { await record(modules); return modules; },
});

const unused = async () => { throw new Error('Unexpected preview operation'); };

/** Jenzi's own preview, with nothing but the Expo folder behind it. */
export function expoPreview(dataDir: string, template: string, version: string,
  { dependencies = {}, runPhone = unused, reporter }: {
    dependencies?: Record<string, string>; runPhone?: Parameters<typeof createExpoPreview>[4]['runPhone'];
    reporter?: Parameters<typeof createExpoPreview>[4]['reporter'];
  } = {}) {
  return createExpoPreview(dataDir, 'http://localhost', { bind: unused },
    { expoAppFiles: { 'app.json': '{"expo":{}}', 'package.json': '{}' }, expoFacesFiles: {}, expoDependencies: { expo: version, ...dependencies } },
    { linkedTemplate: template, linkedWebModules: '', linkedBoard: { initialBoard: { tasks: [] }, maxTitleLength: 80,
      reduceBoard: ({ board }) => board }, listenTcp: unused, runPhone, serveStatic: unused,
      enableStaticPreviewStorage: html => html, previewErrorScript: '', isAppId: () => true, reporter });
}
