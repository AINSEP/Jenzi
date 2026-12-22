// Phone QA harness: which Expo capabilities does Jenzi's own code refuse, and where?
// It calls Jenzi's real checks (no copies): expoGoExcluded / expoGoDependencies (what the phone SDK stages),
// planFeature (the move-feature import resolver), isEditableSourcePath (what a workspace may hold) and the
// pinned faces scaffold (index.js, app.json). With --metro it also opens a tiny app per refused package through
// serve.mts, so the report shows the error a real phone preview gives.
//
//   node development/phone-qa/gate.mts --sdk <staged sdk node_modules> --out <dir> [--metro --data <dir>]
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { expoGoDependencies, expoGoExcluded } from '../../features/preview/src/server/expo-go-modules.ts';
import { expoDependencies, expoFacesFiles } from '../../apps/shell/server/starter.ts';

const { values: args } = parseArgs({ options: {
  sdk: { type: 'string' }, out: { type: 'string' }, metro: { type: 'boolean', default: false }, data: { type: 'string' },
} });
const out = resolve(args.out!);
await mkdir(out, { recursive: true });
const repo = fileURLToPath(new URL('../../', import.meta.url));
const goFile = 'features/preview/src/server/expo-go-modules.ts';
const goSource = await readFile(join(repo, goFile), 'utf8');
const goLines = goSource.split('\n');
const bundled = JSON.parse(await readFile(join(args.sdk!, 'expo', 'bundledNativeModules.json'), 'utf8')) as Record<string, string>;
const core = Object.keys(expoDependencies);
const goModules = new Set(Object.keys(expoGoDependencies(bundled, core)));
const template = JSON.parse(await readFile(join(repo, 'examples/linked-task-list/package.json'), 'utf8'));
const bothDeps = new Set(Object.keys(template.dependencies ?? {}));

/** The line of the exclude set that names the package, and the comment bullet that gives the reason. */
function refusal(name: string) {
  if (!expoGoExcluded.has(name)) return undefined;
  const line = goLines.findIndex((text) => text.includes(`'${name}'`) && !text.trim().startsWith('*')) + 1;
  const bullet = goLines.find((text) => text.trim().startsWith('* -') && text.includes(name))
    ?? goLines.find((text, index) => text.trim().startsWith('* -') && goLines[index + 1]?.includes(name));
  return { where: `${goFile}:${line}`, reason: (bullet ?? '').replace(/^\s*\*\s*-\s*/, '').split(':')[0]!.trim() };
}

// move-feature's resolver, called the way project-tools does, with the staged module set.
let planFeature: ((source: Record<string, string>, files: unknown, expoGo: ReadonlySet<string>) => Promise<unknown>) | undefined;
let planFeatureError: string | undefined;
try { ({ planFeature } = await import('../../apps/shell/server/move-feature.ts')); }
catch (error) { planFeatureError = String((error as Error).message ?? error).slice(0, 300); }
async function moveFeatureAccepts(path: string) {
  if (!planFeature) return { ok: undefined, error: planFeatureError };
  const source = {
    'core/mix.ts': 'export const mix = 1;\n',
    'web/src/App.jsx': "import { mix } from '../../core/mix';\nexport default function App() { return mix; }\n",
    'mobile/src/App.tsx': `import { mix } from '../../core/mix';\nimport * as probe from '${path}';\nexport default function App() { return [mix, probe]; }\n`,
  };
  try {
    await planFeature(source, Object.keys(source).map((from) => ({ from, path: from })), goModules);
    return { ok: true };
  } catch (error) { return { ok: false, error: String((error as Error).message ?? error).slice(0, 200) }; }
}

const imports = [...Object.keys(bundled), '@expo/ui/swift-ui', '@expo/ui/swift-ui/modifiers', '@expo/ui/jetpack-compose',
  'expo-router/native-tabs', 'expo-sqlite/kv-store', 'react-native-reanimated', 'expo/fetch'];
const rows = [];
for (const name of [...new Set(imports)].sort()) {
  const root = name.startsWith('@') ? name.split('/').slice(0, 2).join('/') : name.split('/')[0]!;
  rows.push({
    import: name,
    inBundledList: Object.hasOwn(bundled, root),
    stagedByJenzi: goModules.has(root) || core.includes(root),
    installed: existsSync(join(args.sdk!, root, 'package.json')),
    refused: refusal(root),
    moveFeature: await moveFeatureAccepts(name),
    bothTemplateHasIt: bothDeps.has(root),
  });
}

// Workspace and scaffold limits that no package list shows.
const { isEditableSourcePath: editable } = await import('../../apps/shell/src/shared/contracts.ts').catch((error) => {
  throw new Error(`Could not load apps/shell/src/shared/contracts.ts: ${String((error as Error).message ?? error)}`);
});
const scaffold = {
  indexJs: expoFacesFiles['mobile/index.js'],
  appJson: expoFacesFiles['mobile/app.json'],
  packageJsonMain: JSON.parse(expoFacesFiles['package.json'] ?? '{}').main ?? JSON.parse(expoFacesFiles['mobile/package.json'] ?? '{}').main,
  assets: Object.fromEntries(['mobile/src/assets/logo.png', 'mobile/src/assets/tone.wav', 'mobile/src/assets/font.ttf', 'mobile/assets/icon.png', 'mobile/app.json', 'mobile/index.js', 'mobile/app/_layout.tsx']
    .map((path) => [path, editable(path)])),
};

// Optional: what a real phone preview says when an app imports a refused package.
const metro: Record<string, unknown> = {};
if (args.metro) {
  for (const name of ['expo-camera', 'expo-maps', 'react-native-maps', '@shopify/react-native-skia', 'expo-image-manipulator', 'expo-router', 'expo-glass-effect']) {
    const dir = join(out, 'metro-apps', name.replace(/[^\w-]+/g, '-'));
    await mkdir(join(dir, 'mobile/src'), { recursive: true });
    await mkdir(join(dir, 'core'), { recursive: true });
    await writeFile(join(dir, 'jenzi.json'), '{"version":1,"faces":["mobile"]}');
    await writeFile(join(dir, 'core/ports.ts'), 'export {};\n');
    await writeFile(join(dir, 'mobile/src/App.tsx'), `import * as probe from '${name}';\nimport { Text } from 'react-native';\nexport default function App() { return <Text>{Object.keys(probe).length} exports from ${name}</Text>; }\n`);
    const runOut = join(out, 'metro-runs', name.replace(/[^\w-]+/g, '-'));
    const child = spawn(process.execPath, [join(repo, 'development/phone-qa/serve.mts'), '--app', 'dir:' + dir, '--data', args.data!, '--out', runOut], { stdio: 'inherit' });
    const began = Date.now();
    let status: { state?: string; error?: string } = {};
    while (Date.now() - began < 300_000) {
      await new Promise((done) => setTimeout(done, 3000));
      try { status = JSON.parse(await readFile(join(runOut, 'status.json'), 'utf8')); } catch {}
      if (status.state === 'ready' || status.state === 'failed' || child.exitCode !== null) break;
    }
    child.kill('SIGTERM');
    await new Promise((done) => { if (child.exitCode !== null) done(null); else child.once('exit', done); });
    const log = await readFile(join(runOut, 'metro.log'), 'utf8').catch(() => '');
    metro[name] = { state: status.state ?? 'timeout', error: status.error, seconds: Math.round((Date.now() - began) / 1000),
      logError: log.split('\n').filter((line) => /Unable to resolve|error|Error/.test(line)).slice(0, 4).join('\n').slice(0, 600) };
    console.log(`[phone-qa] metro ${name}: ${metro[name] && (metro[name] as { state: string }).state}`);
  }
}

await writeFile(join(out, 'gate.json'), JSON.stringify({ sdkExpo: bundled.expo ?? null, staged: goModules.size, rows, scaffold, metro, planFeatureError }, null, 2));
// Jenzi stages these packages, so their previews must start. gate.json is written first, so the report still shows why.
const broken = Object.entries(metro).filter(([name, run]) => goModules.has(name) && (run as { state: string }).state !== 'ready');
for (const [name, run] of broken) console.log(`::error title=phone preview ${name}::${(run as { error?: string }).error ?? 'did not start'}`);
if (broken.length) process.exitCode = 1;
console.log(`[phone-qa] gate: ${rows.filter((row) => row.refused).length} refused, ${rows.filter((row) => row.moveFeature.ok === false).length} rejected by move-feature`);
