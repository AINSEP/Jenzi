// Phone QA harness: what one probe screen said, read from the commands.json Maestro saves for each flow it runs.
//   node development/phone-qa/probe-verdict.mjs --id <screen> --maestro <exit code> --debug <folder> [--keep <file>]
// Prints the screen's row for probe.jsonl. device.sh's probe flow copies the screen's status line into the label of a
// step, "VERDICT ${maestro.copiedText}". Maestro's terminal output prints that label before filling it in, so only
// commands.json, under metadata.evaluatedCommand, holds the text the screen showed.
import { copyFileSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/** `ok` and `failed` carry the screen's own text; `none` means no OK/FAILED line was read, and says why. */
export function probeVerdict(commandsJson, { id, platform } = {}) {
  let steps;
  try { steps = JSON.parse(commandsJson); } catch { return { outcome: 'none', text: 'Maestro saved no readable commands.json' }; }
  const labels = (Array.isArray(steps) ? steps : [])
    .map((step) => step?.metadata?.evaluatedCommand?.assertConditionCommand?.label)
    .filter((label) => label?.startsWith('VERDICT '));
  if (!labels.length) return { outcome: 'none', text: 'the flow stopped before it read the screen' };
  const text = labels.at(-1).slice('VERDICT '.length).trim();
  if (text.startsWith('OK: ')) return { outcome: 'ok', text };
  if (text.startsWith('FAILED: ')) {
    if (platform === 'android' && id === 'mesh-gradient' && /ViewManagerAdapter_ExpoMeshGradient(?:_[\w-]+)?["']? was not found in the UIManager/i.test(text)) {
      return { outcome: 'known-limit', text };
    }
    return { outcome: 'failed', text };
  }
  return { outcome: 'none', text: 'the screen showed no OK or FAILED line in time' };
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
  const { values: args } = parseArgs({ options: { id: { type: 'string' }, platform: { type: 'string' }, maestro: { type: 'string' }, debug: { type: 'string' }, keep: { type: 'string' } } });
  // Maestro names the folder inside --debug after the flow, so look for the file instead of building its path.
  let commandsJson = '';
  try {
    const found = readdirSync(args.debug, { recursive: true }).find((path) => /(^|\/)commands\.json$/.test(path));
    if (found) {
      commandsJson = readFileSync(join(args.debug, found), 'utf8');
      if (args.keep) copyFileSync(join(args.debug, found), args.keep);
    }
  } catch (error) { console.error(`probe-verdict: ${error.message}`); }
  const row = { id: args.id, maestro: Number(args.maestro), ...probeVerdict(commandsJson, args) };
  console.log(JSON.stringify({ ...row, passed: probePassed(row), accepted: probeAccepted(row), summary: describeProbe(row) }));
}
