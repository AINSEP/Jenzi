// Phone QA harness, step 1: stage the app's Expo SDK and start Metro with Jenzi's own code, as the owner's
// Phone preview does (createExpoPreview's approved install, then createPhonePreview + runPhonePreview).
// It writes status.json ({ state, url, error }) and metro.log into --out, and keeps Metro up until SIGTERM.
//
//   node development/phone-qa/serve.mts --app starter|fieldnotes|dir:<folder> --data <dir> --out <dir> [--install-only] [--all-packages]
// --all-packages also fetches every package of Expo's catalog, which the probe app needs to list and open them all.
// status.json names the SDK copy in use (sdk), which changes when an add-on is fetched.
//
// starter    = the Mobile starter a new Jenzi phone app gets (apps/shell/server/starter.ts phoneStarter, faces layout).
// fieldnotes = the Web + Expo ("Both") template in examples/linked-task-list, served the linked way with its Board.
// dir:<path> = any app folder laid out like a Jenzi workspace (jenzi.json, core/, mobile/src/, optional web/), with an
//              optional phone-qa.json {name, platform}.
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createExpoPreview } from '../../features/preview/src/server/expo-preview.ts';
import { runPhonePreview } from '../../features/preview/src/server/expo-phone-lan.ts';
import { linkedStarterFiles } from '../../features/preview/src/server/linked.ts';
import { createPortPlan, listenTcp } from '../../apps/shell/server/port-plan.ts';
import { expoAppFiles, expoDependencies, expoFacesFiles, phoneStarter } from '../../apps/shell/server/starter.ts';
import { previewPackages } from '../../apps/shell/server/shipping-packages.ts';
import { isAppTestPath } from '../../apps/shell/server/app-test-layout.ts';
import { initialBoard, maxTitleLength, reduceBoard } from '../../examples/linked-task-list/core/logic.ts';

type Files = Record<string, string>;
const { values: args } = parseArgs({ options: { app: { type: 'string' }, data: { type: 'string' }, out: { type: 'string' }, 'install-only': { type: 'boolean', default: false },
  'all-packages': { type: 'boolean', default: false } } });
if (!args.app || !args.data || !args.out) throw new Error('Usage: serve.mts --app <starter|fieldnotes|dir:path> --data <dir> --out <dir>');
const out = resolve(args.out);
const data = resolve(args.data);
await mkdir(out, { recursive: true });
await mkdir(data, { recursive: true });
const template = fileURLToPath(new URL('../../examples/linked-task-list/', import.meta.url));
const id = 'qa-' + args.app.replace(/[^\w-]+/g, '-').slice(0, 40);

const status = (state: string, extra: Record<string, unknown> = {}) =>
  writeFile(join(out, 'status.json'), JSON.stringify({ app: args.app, state, at: new Date().toISOString(), ...extra }, null, 2));

/** The app's source files, read like a Jenzi workspace: node_modules and build output skipped. */
async function readApp(root: string): Promise<Files> {
  const files: Files = {};
  async function walk(dir: string) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (['node_modules', '.git', 'dist', 'dist-web', '.expo'].includes(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (/\.(?:[cm]?[jt]sx?|json|css)$/.test(entry.name)) files[relative(root, path)] = await readFile(path, 'utf8');
    }
  }
  await walk(root);
  return files;
}

async function appUnderTest(): Promise<{ name: string; files: Files; linked: boolean }> {
  if (args.app === 'starter') return { name: 'Jenzi Mobile starter', files: phoneStarter, linked: false };
  if (args.app === 'fieldnotes') return { name: 'Fieldnotes', files: await linkedStarterFiles(template), linked: true };
  if (args.app!.startsWith('dir:')) {
    const files = await readApp(resolve(args.app!.slice(4)));
    // Jenzi keeps the app's platform outside its files. phone-qa.json says it: "linked" is a Both app made from the
    // Fieldnotes template; anything else with a mobile/ face is staged on the phone SDK like a Mobile app.
    const meta = JSON.parse(files['phone-qa.json'] ?? '{}') as { name?: string; platform?: string };
    return { name: meta.name ?? JSON.parse(files['mobile/app.json'] ?? '{"expo":{"name":"App"}}').expo?.name ?? 'App', files,
      linked: meta.platform === 'linked' };
  }
  throw new Error('Unknown --app ' + args.app);
}

// Jenzi's real port plan and listener, not a copy, so a change to their contract reaches this harness too.
const portPlan = createPortPlan();

const unused = () => { throw new Error('Not used by the phone QA harness.'); };
const expo = createExpoPreview(data, 'http://127.0.0.1:1', portPlan, { expoAppFiles, expoFacesFiles, expoDependencies }, {
  linkedTemplate: template,
  linkedWebModules: template,
  listenTcp,
  runPhone: input => runPhonePreview({ ...input, portPlan, listenTcp }),
  serveStatic: unused,
  enableStaticPreviewStorage: html => html,
  previewErrorScript: '',
  isAppId: value => /^[\w-]+$/.test(value),
  linkedBoard: { initialBoard, maxTitleLength, reduceBoard: ({ command, ...input }) => reduceBoard({ ...input, command: command as never }) },
});

const shutdown = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => shutdown.abort());
const flushLogs = () => writeFile(join(out, 'metro.log'), expo.phone.logs(id)).catch(() => {});
const logTimer = setInterval(flushLogs, 3000);

try {
  const app = await appUnderTest();
  await status('installing', { linked: app.linked, name: app.name });
  const began = Date.now();
  // The phone preview's Expo download runs exactly these installs.
  if (app.linked) await expo.linked.installApproved(shutdown.signal);
  else await expo.installApproved(shutdown.signal);
  if (args['all-packages']) await expo.addPackages([...await expo.goModules()], shutdown.signal);
  const installSeconds = Math.round((Date.now() - began) / 1000);
  const goModules = app.linked ? [] : [...await expo.goModules()].sort();
  await status('starting', { linked: app.linked, name: app.name, installSeconds, goModules: goModules.length });
  await writeFile(join(out, 'expo-go-modules.txt'), goModules.join('\n') + '\n');
  if (args['install-only']) { await status('installed', { linked: app.linked, installSeconds, goModules: goModules.length, sdk: await expo.sdkModules() }); process.exit(0); }
  const linked = app.linked ? await expo.linked.phone(id, app.files) : undefined;
  const packages = await previewPackages({ platform: app.linked ? 'linked' : 'expo', files: app.files }, linked ? [linked.modules] : [],
    await expo.sharedPackages([]), isAppTestPath);
  await expo.phone.open({
    id, signal: shutdown.signal,
    send(url, notice) {
      void status('ready', { url, notice, linked: app.linked, name: app.name, installSeconds, readySeconds: Math.round((Date.now() - began) / 1000) });
      console.log('[phone-qa] ready ' + url);
    },
    prepare: async () => ({ app: { name: app.name }, files: app.files, linked, packages, layout: 'faces' as const }),
  });
  if (!shutdown.signal.aborted) await status('stopped', { error: 'Metro exited by itself.' });
} catch (error) {
  console.error('[phone-qa] failed', error);
  await status('failed', { error: String((error as Error)?.message ?? error).slice(0, 2000) });
  process.exitCode = 1;
} finally {
  clearInterval(logTimer);
  await flushLogs();
  await expo.close().catch(() => {});
}
