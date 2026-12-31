// Phone QA harness: build the README for the qa/phone-screenshots branch from one run's results.
//   node development/phone-qa/report.mjs --root <site dir> --run-url <url>
// Env: QA_TESTED (the branch and commit under test, named in the README).
// <site dir> holds gate/gate.json and <platform>/<app>/{result.json,shots/*.png,...} from device.sh.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({ options: { root: { type: 'string' }, 'run-url': { type: 'string', default: '' } } });
const root = args.root;
const read = (path, fallback) => { try { return JSON.parse(readFileSync(join(root, path), 'utf8')); } catch { return fallback; } };
const pngs = (dir) => {
  const found = [];
  const walk = (path) => {
    if (!existsSync(path)) return;
    for (const entry of readdirSync(path)) {
      const full = join(path, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (entry.endsWith('.png')) found.push(relative(root, full));
    }
  };
  walk(join(root, dir));
  return found.sort();
};
const img = (path, width = 260) => path ? `<img src="${encodeURI(path)}" width="${width}" alt="${path.split('/').pop()}">` : '_no screenshot_';
const shotNamed = (platform, app, name) => pngs(`${platform}/${app}`).find((path) => path.endsWith(`/${name}.png`));
const platforms = ['ios', 'android'];
const apps = (platform) => existsSync(join(root, platform)) ? readdirSync(join(root, platform)).filter((name) => statSync(join(root, platform, name)).isDirectory()) : [];
const result = (platform, app) => read(`${platform}/${app}/result.json`, undefined);
const lines = [];
const out = (text = '') => lines.push(text);

out('# Phone QA screenshots');
out();
out(`Jenzi phone apps run in Expo Go on an iOS 26 simulator (macos-26 runner) and an Android emulator (ubuntu, KVM), driven by Maestro. Built by \`development/phone-qa/\`.${process.env.QA_TESTED ? ` Tested: ${process.env.QA_TESTED}.` : ''}${args['run-url'] ? ` Run: ${args['run-url']}` : ''}`);
out();
const devices = platforms.map((platform) => { try { return `${platform}: ${readFileSync(join(root, platform, `device-${platform}.txt`), 'utf8').trim()}`; } catch { return undefined; } }).filter(Boolean);
if (devices.length) { out(`Devices: ${devices.join(' | ')}`); out(); }

// 1. Liquid Glass first: the owner looks at these first.
out('## Liquid Glass on iOS 26');
out();
const glass = [
  ['ios', 'probe', 'probe-glass', 'GlassView and GlassContainer over a colorful background (expo-glass-effect, through Jenzi)'],
  ['ios', 'probe', 'probe-glass-scrolled', 'The same glass, scrolled over the stripes'],
  ['ios', 'probe', 'probe-swiftui-glass', 'SwiftUI glass buttons (@expo/ui, buttonStyle glass / glassProminent, glassEffect)'],
  ['ios', 'probe', 'probe-swiftui-glass-sheet', 'SwiftUI sheet (BottomSheet, medium detent)'],
  ['ios', 'probe-vanilla', 'probe-glass', 'Glass in a plain Expo app (no Jenzi), for comparison'],
  ['ios', 'probe-vanilla', 'vanilla-native-tabs-glass', 'expo-router native tabs (Liquid Glass tab bar), plain Expo only: Jenzi refuses expo-router'],
];
out('| What | Screenshot |');
out('|---|---|');
for (const [platform, app, name, what] of glass) out(`| ${what} | ${img(shotNamed(platform, app, name), 300)} |`);
out();

// 2. Capability table: Jenzi's refusals (gate.json) against what Expo Go does (probe results).
const gate = read('gate/gate.json', { rows: [], metro: {} });
const gateRow = (pkg) => gate.rows.find((row) => row.import === pkg) ?? gate.rows.find((row) => row.import === pkg.split(' ')[0]);
const probe = (platform, app) => Object.fromEntries((result(platform, app)?.probe ?? []).map((row) => [row.id, row]));
const screenFile = (path) => { try { return readFileSync(new URL(path, import.meta.url), 'utf8'); } catch { return ''; } };
const screens = [...`${screenFile('./apps/capability-probe-vanilla/blocked/screens.ts')}\n${screenFile('./apps/capability-probe/mobile/src/probe/screens.ts')}`
  .matchAll(/id: '([^']+)', title: '([^']+)', pkg: '([^']+)'/g)].map(([, id, title, pkg]) => ({ id, title, pkg }));
const verdict = (row) => {
  if (!row) return 'not run';
  const text = row.summary.replace(/\s+/g, ' ').replace(/\|/g, '/').slice(0, row.id === 'all-modules' ? undefined : 200);
  return row.passed || row.accepted ? text : `**${text}**`;
};
out('## Capabilities: does Jenzi block it, and does it work in Expo Go?');
out();
out('"Through Jenzi" = the probe app staged and served by Jenzi\'s own phone preview code. "Plain Expo" = the same screens in a normal Expo app, so a failure there is Expo Go\'s limit, not Jenzi\'s.');
out();
out('| Capability | Package | Jenzi blocks? (file:line, stated reason) | iOS 26 through Jenzi | iOS 26 plain Expo | Android through Jenzi | Android plain Expo | Screenshots (iOS / Android) |');
out('|---|---|---|---|---|---|---|---|');
const probes = Object.fromEntries(platforms.flatMap((platform) => ['probe', 'probe-vanilla'].map((app) => [`${platform}/${app}`, probe(platform, app)])));
for (const screen of screens) {
  const row = gateRow(screen.pkg);
  const blocks = row?.refused ? `**yes** ${row.refused.where}: ${row.refused.reason}`
    : row && row.moveFeature?.ok === false ? `**yes** move-feature rejects the import: ${row.moveFeature.error?.slice(0, 80)}`
    : row && !row.stagedByJenzi && !row.installed ? '**not staged**'
    : row ? 'no' : 'n/a';
  const cell = (platform, app) => verdict(probes[`${platform}/${app}`]?.[screen.id]);
  const shots = platforms.map((platform) => img(shotNamed(platform, 'probe', `probe-${screen.id}`) ?? shotNamed(platform, 'probe-vanilla', `probe-${screen.id}`), 120)).join(' ');
  out(`| ${screen.title} | \`${screen.pkg}\` | ${blocks} | ${cell('ios', 'probe')} | ${cell('ios', 'probe-vanilla')} | ${cell('android', 'probe')} | ${cell('android', 'probe-vanilla')} | ${shots} |`);
}
out();
for (const key of Object.keys(probes)) {
  const file = join(root, key, 'pruned.txt');
  if (!existsSync(file)) continue;
  const limits = readFileSync(file, 'utf8').split('\n').filter(line => line.startsWith('[phone-qa] Expo Go unavailable: '));
  if (key.startsWith('android/')) limits.push('Expo Go lacks the ExpoMeshGradient native view for the mesh-gradient screen.');
  for (const line of limits) out(`- ${key} — ${line.replace('[phone-qa] ', '')}`);
}
out();
const refused = gate.rows.filter((row) => row.refused);
if (refused.length) {
  out(`Jenzi's exclude list refuses ${refused.length} of the ${gate.rows.length} imports checked (Expo SDK ${gate.sdkExpo ?? '?'}, ${gate.staged ?? '?'} packages staged):`);
  out();
  for (const row of refused) out(`- \`${row.import}\`: ${row.refused.where}, "${row.refused.reason}"`);
  out();
}
const rejected = gate.rows.filter((row) => row.moveFeature?.ok === false && !row.refused);
if (rejected.length) {
  out(`Imports the staged SDK has but move-feature (apps/shell/server/move-feature.ts) still rejects: ${rejected.map((row) => `\`${row.import}\``).join(', ')}`);
  out();
}
if (Object.keys(gate.metro ?? {}).length) {
  out('What a real Jenzi phone preview says when an app imports a refused package:');
  out();
  out('| Import | Preview state | Error |');
  out('|---|---|---|');
  for (const [name, run] of Object.entries(gate.metro)) out(`| \`${name}\` | ${run.state} | ${String(run.error ?? run.logError ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/').slice(0, 220)} |`);
  out();
}
if (gate.scaffold) {
  out('Scaffold limits (what the user\'s files cannot change):');
  out();
  out(`- \`mobile/index.js\` is written by Jenzi: \`${String(gate.scaffold.indexJs ?? '').trim().replace(/\n/g, ' ').slice(0, 160)}\``);
  out(`- Editable paths: ${Object.entries(gate.scaffold.assets ?? {}).map(([path, ok]) => `\`${path}\` ${ok === true ? 'yes' : ok === false ? '**no**' : ok}`).join(', ')}`);
  out();
}

// 3. Every app, per platform, every screenshot in step order.
for (const platform of platforms) {
  out(`## ${platform === 'ios' ? 'iOS 26 simulator' : 'Android emulator'}`);
  out();
  for (const app of apps(platform)) {
    const res = result(platform, app);
    out(`### ${app}`);
    out();
    if (!res) { out('No result (the job stopped before this app finished).'); out(); continue; }
    out(`Served: ${res.served ? 'yes' : '**no**'}${res.status?.error ? ` (error: ${String(res.status.error).slice(0, 300)})` : ''}. Took ${res.seconds}s.`);
    for (const flow of res.flows ?? []) out(`- flow ${flow.flow}: ${flow.exit === 0 ? 'pass' : `**fail** (exit ${flow.exit})`}`);
    const crawl = read(`${platform}/${app}/crawl.json`, undefined);
    if (crawl?.taps) {
      const dead = crawl.taps.filter((tap) => tap.changed === false);
      for (const note of crawl.notes ?? []) out(`- crawler: ${note.replace(/\s+/g, ' ')}`);
      if (crawl.untried?.length) out(`- crawler: time ran out before ${crawl.untried.length} of ${crawl.targets.length} controls`);
      out(`- crawler: tapped ${crawl.taps.length} controls; ${dead.length} changed nothing${dead.length ? `: ${dead.map((tap) => `"${tap.label}"`).slice(0, 12).join(', ')}` : ''}; error screens: ${crawl.taps.filter((tap) => tap.error).length}`);
    }
    out();
    const shots = pngs(`${platform}/${app}`);
    for (let index = 0; index < shots.length; index += 4) {
      const row = shots.slice(index, index + 4);
      out(`| ${row.map((path) => path.split('/').pop().replace(/\.png$/, '')).join(' | ')} |`);
      out(`|${row.map(() => '---').join('|')}|`);
      out(`| ${row.map((path) => img(path, 200)).join(' | ')} |`);
      out();
    }
  }
}
out('## Caching');
out();
out('The emulator and the simulator are not rebuilt from scratch each run. actions/cache keeps the Android system image and a booted AVD snapshot, Maestro, Expo Go downloads, and Jenzi\'s staged Expo SDK (keyed on the files that decide what is staged). The iOS simulator ships with the macos-26 runner image, so it only needs a boot.');
writeFileSync(join(root, 'README.md'), lines.join('\n') + '\n');
console.log(`[phone-qa] README: ${lines.length} lines`);
