// Phone QA harness: what each probe screen said, read from the commands.json Maestro saves for a flow it runs.
//   node development/phone-qa/probe-verdict.mjs --screens "<id> ..." --maestro <exit code> --debug <folder> [--keep <file>]
// Prints a probe.jsonl row for each screen the flow got to. device.sh's flow visits several screens and copies each
// status line into the label of a step, "VERDICT <id> ${maestro.copiedText}". Maestro's terminal output prints that
// label before filling it in, so only commands.json, under metadata.evaluatedCommand, holds what the screen showed.
// "DONE <id>" follows the screen's last screenshot, and "RETAP <id>-..." a tap that had to be repeated.
import { copyFileSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const NO_FILE = 'Maestro saved no readable commands.json';
const STOPPED = 'the flow stopped before it read the screen';

function readSteps(commandsJson) {
  try {
    const steps = JSON.parse(commandsJson);
    return Array.isArray(steps) ? steps : [];
  } catch { return undefined; }
}
const labelOf = (step) => step?.metadata?.evaluatedCommand?.assertConditionCommand?.label ?? '';

/** `ok` and `failed` carry the screen's own text; `none` means no OK/FAILED line was read, and says why. */
function classify(text, { id, platform } = {}) {
  if (text.startsWith('OK: ')) return { outcome: 'ok', text };
  if (text.startsWith('FAILED: ')) {
    if (platform === 'android' && id === 'mesh-gradient' && /ViewManagerAdapter_ExpoMeshGradient(?:_[\w-]+)?["']? was not found in the UIManager/i.test(text)) {
      return { outcome: 'known-limit', text };
    }
    return { outcome: 'failed', text };
  }
  return { outcome: 'none', text: 'the screen showed no OK or FAILED line in time' };
}

export function probeVerdict(commandsJson, options) {
  const steps = readSteps(commandsJson);
  if (!steps) return { outcome: 'none', text: NO_FILE };
  const labels = steps.map(labelOf).filter((label) => label.startsWith('VERDICT '));
  if (!labels.length) return { outcome: 'none', text: STOPPED };
  return classify(labels.at(-1).slice('VERDICT '.length).trim(), options);
}

function stoppedAt(steps, id) {
  const target = 'open-' + id;
  const failed = steps.some(step => step?.metadata?.status === 'FAILED'
    && step.metadata.evaluatedCommand?.scrollUntilVisible?.selector?.idRegex === target);
  return { outcome: 'none', text: failed ? `scrolling to ${target} failed` : STOPPED };
}

/**
 * The rows of one flow that visited `ids` in order. It ends at the screen that stopped the flow; the screens after it
 * have no row, so the caller runs them again. A saved-nothing run of several screens names none of them.
 */
export function batchVerdicts(commandsJson, ids, { platform, maestro }) {
  const steps = readSteps(commandsJson);
  if (!steps) return ids.length > 1 ? [] : [{ id: ids[0], maestro, outcome: 'none', text: NO_FILE }];
  const ran = steps.filter((step) => step?.metadata?.status === 'COMPLETED' && labelOf(step));
  const rows = [];
  let since = steps[0]?.metadata?.timestamp;
  for (const id of ids) {
    const verdict = ran.map(labelOf).findLast((label) => label === `VERDICT ${id}` || label.startsWith(`VERDICT ${id} `));
    const done = ran.find((step) => labelOf(step) === `DONE ${id}`);
    const row = { id, maestro: done ? 0 : maestro || 1,
      ...(verdict ? classify(verdict.slice(`VERDICT ${id}`.length).trim(), { id, platform }) : stoppedAt(steps, id)) };
    const retaps = ran.map(labelOf).filter((label) => label.startsWith(`RETAP ${id}-`)).map((label) => label.slice(`RETAP ${id}-`.length));
    if (retaps.length) row.retaps = retaps;
    if (done) {
      row.seconds = Math.round((done.metadata.timestamp - since) / 1000);
      since = done.metadata.timestamp;
    }
    rows.push(row);
    if (!done) break;
  }
  return rows;
}

/** One line for the log, the annotation and the report table. */
export function describeProbe({ outcome, text, maestro }) {
  if (outcome === 'none') return `no verdict read: ${text} (maestro exit ${maestro})`;
  const summary = outcome === 'known-limit' ? `Known Android Expo Go limit: ${text}` : text;
  return maestro === 0 ? summary : `${summary} (then the flow stopped, maestro exit ${maestro})`;
}
/** Only OK passes, and only when the rest of the flow (animation wait, screenshots) finished too. */
export const probePassed = (row) => row.outcome === 'ok' && row.maestro === 0;
export const probeAccepted = (row) => row.maestro === 0 && (row.outcome === 'ok' || row.outcome === 'known-limit');

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values: args } = parseArgs({ options: { screens: { type: 'string' }, platform: { type: 'string' }, maestro: { type: 'string' }, debug: { type: 'string' }, keep: { type: 'string' } } });
  // Maestro names the folder inside --debug after the flow, so look for the file instead of building its path.
  let commandsJson = '';
  try {
    const found = readdirSync(args.debug, { recursive: true }).find((path) => /(^|\/)commands\.json$/.test(path));
    if (found) {
      commandsJson = readFileSync(join(args.debug, found), 'utf8');
      if (args.keep) copyFileSync(join(args.debug, found), args.keep);
    }
  } catch (error) { console.error(`probe-verdict: ${error.message}`); }
  for (const row of batchVerdicts(commandsJson, args.screens.split(/\s+/).filter(Boolean), { platform: args.platform, maestro: Number(args.maestro) })) {
    const lost = row.retaps ? ` (a tap did nothing and was pressed again: ${row.retaps.join(', ')})` : '';
    console.log(JSON.stringify({ ...row, passed: probePassed(row), accepted: probeAccepted(row), summary: describeProbe(row) + lost }));
  }
}
