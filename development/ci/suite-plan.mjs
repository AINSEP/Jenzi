import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const excluded = new Set([
  // Native desktop, display, or speech. Instance ports also needs real Expo.
  'desktop-cdp', 'desktop-linked-compat', 'instance-ports', 'sidebar-reorder', 'voice-input',
  // Real Expo SDK/linked export or a demo, not fixture software.
  'design-export', 'linked-board-actions', 'linked-board-fields', 'linked-board-rule',
  'linked-demo', 'linked-legacy-layout', 'linked-preview-browser', 'phone-qr', 'phone-qr-verify',
]);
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
