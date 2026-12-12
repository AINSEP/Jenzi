import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const excluded = new Set([
  // Native desktop, display, or speech. Instance ports also needs real Expo.
  'desktop-cdp', 'desktop-linked-compat', 'instance-ports', 'sidebar-reorder', 'voice-input',
  // Signed-in real provider.
  'linked-agent',
  // Real Expo SDK/linked export or a demo, not fixture software.
  'design-export', 'linked-board-actions', 'linked-board-fields', 'linked-board-rule',
  'linked-demo', 'linked-legacy-layout', 'linked-preview-browser', 'phone-qr', 'phone-qr-verify',
]);
const tracked = () => execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
export const isE2E = file => /\/e2e\/.+\.(test|spec)\.mjs$/.test(file);
const included = file => !file.startsWith('evals/') && (/^(apps|features|packages)\/.+\/__tests__\/.+\.test\.ts$/.test(file)
  || /^development\/.+\.test\.mjs$/.test(file) || isE2E(file));
export function planSuite(count) {
  const timings = new Map([...readFileSync(new URL('../../ADS-memory/.local-artifacts/ci-tool-coverage/test-timings.md', import.meta.url), 'utf8')
    .matchAll(/^\| `([^`]+)` \| ([\d.]+) \|/gm)].map(([, file, seconds]) => [file, Number(seconds)]));
  const weight = file => timings.get(file) ?? (isE2E(file) ? 45 : 2);
  const files = tracked().filter(file => included(file) && !excluded.has(file.split('/').at(-1).replace(/\.test\.mjs$/, '')));
  const shards = Array.from({ length: count }, () => ({ seconds: 0, files: [] }));
  for (const file of files.sort((a, b) => weight(b) - weight(a) || a.localeCompare(b))) {
    const first = isE2E(file) ? shards.reduce((best, shard) => shard.seconds < best.seconds ? shard : best) : shards[0];
    first.files.push(file);
    first.seconds += weight(file);
  }
  return shards;
}
