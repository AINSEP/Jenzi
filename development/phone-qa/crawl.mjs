// Phone QA harness: tap every labeled control on the open screen, one at a time, with Maestro.
// Before and after each tap it reads Maestro's view hierarchy, so the report can say which taps changed nothing
// (a dead button) and which raised an error screen. Each tap leaves a screenshot.
//
//   node development/phone-qa/crawl.mjs --device <id> --platform ios|android --app-id <bundle> --shots <dir> --json <file>
//   node development/phone-qa/crawl.mjs --device <id> --read-status   (prints the probe screen's OK/FAILED line)
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({ options: {
  device: { type: 'string' }, platform: { type: 'string' }, 'app-id': { type: 'string' }, shots: { type: 'string' },
  json: { type: 'string' }, max: { type: 'string', default: '24' }, prefix: { type: 'string', default: 'crawl' }, minutes: { type: 'string', default: '10' }, 'read-status': { type: 'boolean', default: false },
  'check-screen': { type: 'boolean', default: false }, control: { type: 'string', multiple: true, default: [] }, switch: { type: 'string', multiple: true, default: [] },
} });
const android = args.platform === 'android';
const namedControls = new Map(args.control.map((label, index) => [label, index]));
if (args.shots) await mkdir(args.shots, { recursive: true });

// On iOS, --no-reinstall-driver keeps Maestro's XCUITest runner up between commands (device.sh does the same).
const keepDriver = args.platform === 'ios' ? ['--no-reinstall-driver'] : [];
const commandLimit = args.platform === 'ios' ? 600_000 : 240_000;
function maestro([command, ...rest], timeout = commandLimit) {
  return new Promise((resolve) => {
    execFile('maestro', ['--device', args.device, command, ...keepDriver, ...rest], { timeout, maxBuffer: 64 * 1024 * 1024, cwd: args.shots ?? process.cwd() },
      (error, stdout, stderr) => resolve({ ok: !error, stdout: String(stdout), stderr: String(stderr) }));
  });
}

const errorScreen = /Render Error|Uncaught|Unable to resolve|TypeError|ReferenceError|Invariant Violation|There was a problem|Something went wrong|couldn.t open|Error:/i;
const systemLabel = /^(?:\d{1,2}:\d{2}.*|Battery.*|.*Wi-?Fi.*|.*signal.*|Cellular.*|Location.*|No SIM.*|Airplane.*|Do Not Disturb.*|Android System.*|space|return|shift|delete|Next keyboard|Dictate|emoji|.)$/i;

function flatten(tree, list = [], controlLabels) {
  if (tree?.attributes) {
    list.push(tree.attributes);
    if (controlLabels && String(tree.attributes.clickable) === 'true') {
      controlLabels.set(tree.attributes, controlLabel(tree));
    }
  }
  for (const child of tree?.children ?? []) flatten(child, list, controlLabels);
  return list;
}
function bounds(value) {
  const match = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(value ?? '');
  return match ? match.slice(1).map(Number) : undefined;
}
const label = (node) => String(node.accessibilityText || node.text || node['content-desc'] || '').trim();

function controlLabel(tree) {
  const own = label(tree.attributes ?? {});
  if (own || !android) return own;
  for (const child of tree.children ?? []) {
    if (String(child.attributes?.clickable) === 'true') continue;
    const text = controlLabel(child);
    if (text) return text;
  }
  return '';
}

let unread = '';
async function hierarchy(timeout) {
  // Plain `hierarchy` prints the tree as JSON; `--compact` prints CSV, which never parsed here.
  const result = await maestro(['hierarchy'], timeout);
  const start = result.stdout.indexOf('{');
  unread = (result.stderr || result.stdout).trim().slice(-400);
  if (!result.ok) return undefined;
  try { return start < 0 ? undefined : JSON.parse(result.stdout.slice(start)); }
  catch { return undefined; }
}

function screenOf(tree) {
  const controlLabels = new Map();
  const nodes = flatten(tree, [], android ? controlLabels : undefined);
  const boxes = nodes.map((node) => bounds(node.bounds)).filter(Boolean);
  const width = Math.max(1, ...boxes.map((box) => box[2]));
  const height = Math.max(1, ...boxes.map((box) => box[3]));
  const visible = nodes.filter((node) => {
    const box = bounds(node.bounds);
    return box && box[3] > height * 0.06 && box[1] < height * 0.97;
  });
  const texts = [...new Set(visible.map(label).filter((text) => text && !systemLabel.test(text)))];
  const signature = visible.map((node) => [label(node), node.checked, node.selected, node.enabled, node.focused, node.value].join('|')).filter((row) => !systemLabel.test(row.split('|')[0])).join('\n');
  return { nodes: visible, controlLabels, texts, signature, width, height, error: texts.find((text) => errorScreen.test(text)) };
}

function tappable(node, text, input) {
  if (String(node.enabled) === 'false' || String(node.selected) === 'true') return false;
  if (android) return String(node.clickable) === 'true';
  // The iOS hierarchy omits the native role. Use known fixture labels, a test ID or an input hint.
  const id = node['resource-id'];
  return namedControls.has(text) || Boolean(id && id !== text) || input;
}

function usableLabel(text, seen) {
  if (!text || text.length > 60 || seen.has(text) || systemLabel.test(text)) return false;
  return !namedControls.size || namedControls.has(text);
}

function tapTarget(screen, node, seen) {
  const text = screen.controlLabels.get(node) ?? label(node);
  const box = bounds(node.bounds);
  if (!box || !usableLabel(text, seen)) return;
  const area = (box[2] - box[0]) * (box[3] - box[1]);
  if (area > screen.width * screen.height * 0.5 || area < 40) return;
  const input = Boolean(node.hintText) || /EditText|TextField/.test(String(node.class ?? ''));
  if (!tappable(node, text, input)) return;
  // An iPhone switch row only responds on the switch itself, at its right end.
  const across = !android && args.switch.includes(text) ? 0.9 : 0.5;
  return { text, input, center: [Math.round(box[0] + (box[2] - box[0]) * across), Math.round((box[1] + box[3]) / 2)] };
}

function candidates(screen) {
  const seen = new Set();
  const picked = [];
  for (const node of screen.nodes) {
    const target = tapTarget(screen, node, seen);
    if (!target) continue;
    seen.add(target.text);
    picked.push(target);
  }
  // Text fields open the keyboard, which covers later controls. Tap them last.
  const order = (target) => namedControls.get(target.text) ?? -1;
  return picked.sort((a, b) => Number(a.input) - Number(b.input) || order(a) - order(b)).slice(0, Number(args.max));
}

function checkedToggleAt(screen, target) {
  if (!android || !screen) return;
  const toggle = screen.nodes.find(node =>
    (screen.controlLabels.get(node) ?? label(node)) === target.text &&
    /\.(?:CheckBox|Switch|ToggleButton)$/.test(node.class ?? '') &&
    String(node.enabled) === 'true' && containsPoint(bounds(node.bounds), target.center));
  const checked = String(toggle?.checked);
  if (checked === 'true' || checked === 'false') return checked;
}

function containsPoint(box, [x, y]) {
  return box && x >= box[0] && y >= box[1] && x < box[2] && y < box[3];
}

const yaml = (value) => JSON.stringify(value);
async function tapFlow(index, target, held = false) {
  const shot = `${args.prefix}-${String(index).padStart(2, '0')}-${target.text.replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'item'}`;
  const flow = join(args.shots, `.${shot}${held ? '-held' : ''}.yaml`);
  await writeFile(flow, [
    `appId: ${args['app-id']}`, '---',
    held ? '- longPressOn:' : '- tapOn:', `    point: ${yaml(target.center.join(','))}`,
    `- waitForAnimationToEnd:`, `    timeout: 3000`,
    `- takeScreenshot: ${yaml(shot)}`, '',
  ].join('\n'));
  const result = await maestro(['test', flow]);
  return { shot: shot + '.png', ok: result.ok, log: (result.stdout + result.stderr).slice(-1500) };
}

// --read-status: print the probe screen's own verdict ("OK: ..." or "FAILED: ...") from the view hierarchy.
if (args['read-status']) {
  const tree = await hierarchy(90_000);
  const texts = tree ? flatten(tree).map(label) : [];
  const verdict = texts.find((text) => /^(?:OK|FAILED): /.test(text)) ?? texts.find((text) => /^(?:OK|FAILED)/.test(text));
  console.log(JSON.stringify({ verdict: verdict ?? null, hierarchy: Boolean(tree), texts: texts.filter(Boolean).slice(0, 40) }));
  process.exit(0);
}

if (args['check-screen']) {
  const tree = await hierarchy(90_000);
  const screen = tree && screenOf(tree);
  const failure = screen?.error ?? (!screen?.texts.length && 'No readable app screen');
  console.log(JSON.stringify({ texts: screen?.texts ?? [], error: failure || undefined, diagnostic: tree ? undefined : unread }));
  process.exit(failure ? 1 : 0);
}

const report = { platform: args.platform, startedAt: new Date().toISOString(), taps: [], notes: [] };
let before = await hierarchy();
if (!before) {
  report.notes.push(`Maestro could not read the view hierarchy, so no controls were tapped. ${unread}`);
} else {
  const first = screenOf(before);
  report.initialTexts = first.texts;
  report.initialError = first.error;
  const targets = candidates(first);
  report.targets = targets.map((target) => target.text);
  if (!targets.length) {
    const unlabeled = first.nodes.filter((node) => String(node.clickable) === 'true' && !first.controlLabels.get(node)).length;
    report.notes.push(`Found no control to tap (${unlabeled} tappable items had no label).`);
  }
  // A tap takes seconds on Android and minutes on a slow iPhone simulator, so the whole crawl has a time limit.
  const deadline = Date.now() + Number(args.minutes) * 60_000;
  let index = 1;
  for (const [position, firstTarget] of targets.entries()) {
    if (Date.now() > deadline) { report.untried = targets.slice(position).map((left) => left.text); break; }
    const was = screenOf(before);
    const target = candidates(was).find(item => item.text === firstTarget.text);
    if (!target) {
      (report.noLongerVisible ??= []).push(firstTarget.text);
      continue;
    }
    const position0 = index++;
    let tap = await tapFlow(position0, target);
    let after = await hierarchy();
    let now = after ? screenOf(after) : undefined;
    // A CI iPhone simulator loses some short taps (Maestro reports them done). Press again, held, before calling the
    // control dead: a dead control does not react to that either.
    const retapped = !android && tap.ok && now?.signature === was.signature;
    if (retapped) {
      tap = await tapFlow(position0, target, true);
      after = await hierarchy();
      now = after ? screenOf(after) : undefined;
    }
    const checked = checkedToggleAt(was, target);
    const unchangedToggle = checked !== undefined && checked === checkedToggleAt(now, target);
    report.taps.push({ label: target.text, input: target.input, point: target.center, tapped: tap.ok, screenshot: tap.shot,
      changed: now ? now.signature !== was.signature : undefined,
      appeared: now ? now.texts.filter((text) => !was.texts.includes(text)).slice(0, 12) : [],
      vanished: now ? was.texts.filter((text) => !now.texts.includes(text)).slice(0, 12) : [],
      error: now?.error, unchangedToggle: unchangedToggle || undefined, retapped: retapped || undefined, log: tap.ok ? undefined : tap.log });
    if (!after || now?.error) break;
    before = after;
  }
}
// Scroll the screen once and capture it, so long lists show their lower half.
const scrollFlow = join(args.shots, '.scroll.yaml');
await writeFile(scrollFlow, [`appId: ${args['app-id']}`, '---', '- scroll', '- waitForAnimationToEnd', `- takeScreenshot: ${yaml(args.prefix + '-99-scrolled')}`, ''].join('\n'));
const scrolled = await maestro(['test', scrollFlow]);
report.scroll = { ok: scrolled.ok, screenshot: args.prefix + '-99-scrolled.png', log: scrolled.ok ? undefined : (scrolled.stderr || scrolled.stdout).slice(-1500) };
report.finishedAt = new Date().toISOString();
await writeFile(args.json, JSON.stringify(report, null, 2));
console.log(`[phone-qa] crawl ${args.platform}: ${report.taps.length} taps, ${report.taps.filter((tap) => tap.changed === false).length} changed nothing`);
if (report.untried) console.log(`[phone-qa] crawl: ${args.minutes} minutes were up with ${report.untried.length} of ${report.targets.length} controls not tried`);
for (const note of report.notes) console.log(`[phone-qa] crawl: ${note}`);
if (report.notes.length || report.initialError) console.log(`[phone-qa] crawl: on screen: ${JSON.stringify(report.initialTexts ?? []).slice(0, 1500)}`);
for (const tap of report.taps.filter((tap) => tap.error)) console.log(`[phone-qa] crawl: ${JSON.stringify(tap.label)} led to: ${tap.error.slice(0, 300)}`);
// Some effects are outside the hierarchy. An enabled toggle has an explicit checked-state contract.
const failedTaps = report.taps.filter(tap => !tap.tapped || tap.changed === undefined || tap.error || tap.changed === false);
for (const tap of failedTaps) console.log(`[phone-qa] crawl: could not verify the result of ${JSON.stringify(tap.label)}`);
for (const tap of report.taps.filter(tap => tap.retapped)) console.log(`[phone-qa] crawl: the first tap on ${JSON.stringify(tap.label)} did nothing, so it was pressed again, held`);
const unchangedToggles = report.taps.filter(tap => tap.unchangedToggle);
for (const tap of unchangedToggles) console.log(`[phone-qa] crawl: the checked state of ${JSON.stringify(tap.label)} did not change`);
if (!scrolled.ok) console.log('[phone-qa] crawl: scroll failed');
if (!report.taps.length || report.notes.length || report.initialError || failedTaps.length || unchangedToggles.length || !scrolled.ok || report.taps.some(tap => tap.error)) {
  process.exitCode = 1;
}
