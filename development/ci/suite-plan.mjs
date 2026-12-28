import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

// Files the shards cannot run, or can only run in part (run-suite.mjs skips some of their tests there). Each has a job
// in ci.yml that meets its needs. Value: the first port of the file's private range.
export const lanes = {
  // Electron on a virtual display, a provisioned Expo SDK and a LAN address.
  'linux-extra': {
    'design-export': 5570, 'desktop-cdp': 5415, 'desktop-linked-compat': 5410, 'instance-ports': 5415,
    'linked-board-actions': 5500, 'linked-board-fields': 5530, 'linked-board-rule': 5411, 'linked-demo': 5411,
    'linked-legacy-layout': 5520, 'linked-preview-browser': 5418, 'memory-chip': 5540, 'observability-generated': 5460,
    'phone-qr': 5510, 'preview-status': 5550, 'show-the-result': 5560, 'voice-input': 5470,
  },
  // macOS only: the Dock bundle and the desktop's phone QR check.
  macos: { 'desktop-brand': 5550, 'phone-qr-verify': 5411 },
};
// These also run in a shard (without the tests named there); the rest run only in their own job.
const sharded = new Set(['desktop-brand', 'memory-chip', 'observability-generated', 'preview-status', 'show-the-result']);
// sidebar-reorder has its own step in the desktop-walk job.
const excluded = new Set(['sidebar-reorder', ...Object.values(lanes).flatMap(Object.keys).filter(name => !sharded.has(name))]);
export const laneFile = name => `apps/shell/e2e/${name}.test.mjs`;
const tracked = () => execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
export const isE2E = file => /\/e2e\/.+\.(test|spec)\.mjs$/.test(file);
const included = file => !file.startsWith('evals/') && (/^(apps|features|packages)\/.+\/__tests__\/.+\.test\.ts$/.test(file)
  || /^development\/.+\.test\.mjs$/.test(file) || isE2E(file));
// Shard 0 also runs the eval harness and every unit test, so it starts with that time already counted.
const harnessSeconds = 240;
export function planSuite(count, candidates = tracked()) {
  const timings = new Map([...readFileSync(new URL('../../ADS-memory/.local-artifacts/ci-tool-coverage/test-timings.md', import.meta.url), 'utf8')
    .matchAll(/^\| `([^`]+)` \| ([\d.]+) \|/gm)].map(([, file, seconds]) => [file, Number(seconds)]));
  const weight = file => timings.get(file) ?? (isE2E(file) ? 45 : 2);
  const files = candidates.filter(file => included(file) && !excluded.has(file.split('/').at(-1).replace(/\.test\.mjs$/, '')));
  const shards = Array.from({ length: count }, () => ({ seconds: 0, files: [] }));
  const units = files.filter(file => !isE2E(file));
  shards[0].seconds = units.reduce((total, file) => total + weight(file), harnessSeconds);
  for (const file of files.filter(isE2E).sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))) {
    const first = shards.reduce((best, shard) => shard.seconds < best.seconds ? shard : best);
    first.files.push(file);
    first.seconds += weight(file);
  }
  shards[0].files.push(...units.sort());
  return shards;
}
