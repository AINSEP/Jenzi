import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, realpath, symlink } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { extname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from '../../../apps/shell/node_modules/playwright/index.mjs';
import { initialBoard, reduceBoard } from '../core/logic.ts';

const example = fileURLToPath(new URL('../', import.meta.url));
const builder = fileURLToPath(new URL('../../../features/preview/src/server/linked-web-build.mjs', import.meta.url));
// The Both web face builds from Jenzi's own packages, as managed Preview does. The example's own node_modules exists
// only where someone ran npm ci in it, which the CI test shards don't.
const shellModules = fileURLToPath(new URL('../../../apps/shell/node_modules', import.meta.url));
const scratch = process.env.JENZI_TEST_SCRATCH ?? join(homedir(), '.local/share/jenzi-test-scratch/fix-starter-contrast');
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' };
const minimum = 3;

function luminance(color) {
  const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color);
  assert.ok(rgb, `Expected an opaque computed rgb() color, got ${color}`);
  return rgb.slice(1).reduce((sum, channel, index) => {
    const v = Number(channel) / 255;
    return sum + [0.2126, 0.7152, 0.0722][index] * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }, 0);
}

test('starter opens on Ledger and contrast meets 3:1 for Ledger, Pinboard Bold progress and Original inputs', { timeout: 60_000 }, async (t) => {
  const port = Number(process.env.JENZI_PORT ?? 5451);
  assert.ok(Number.isInteger(port) && port >= 5451 && port <= 5459, 'Use only ports 5451–5459 for this check');
  const origin = `http://127.0.0.1:${port}`;
  await mkdir(scratch, { recursive: true });
  const scratchRun = await mkdtemp(join(scratch, 'run-'));
  const dist = join(scratchRun, 'dist');
  const tmp = join(scratchRun, 'browser-tmp');
  await mkdir(tmp);
  const env = { ...process.env, TMPDIR: tmp, TMP: tmp, TEMP: tmp };
  // Like managed Preview: copy the faces into a canonical stage (Rollup resolves HTML entries through symlinks).
  const stage = await realpath(await mkdtemp(join(scratchRun, 'stage-')));
  // Everything the web face reads, as managed Preview stages it: web/tsconfig.json extends the root tsconfig.json.
  for (const part of ['web', 'core', 'tsconfig.json', 'package.json']) await cp(join(example, part), join(stage, part), { recursive: true });
  await symlink(shellModules, join(stage, 'node_modules'), 'dir');
  execFileSync(process.execPath, [builder, stage, dist, './', origin, '', 'web', 'core'], { env, stdio: 'inherit' });

  let board = initialBoard;
  const server = createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, origin);
      if (pathname === '/board') {
        if (req.method === 'POST') {
          const chunks = [];
          for await (const chunk of req) chunks.push(chunk);
          board = reduceBoard({ board, command: JSON.parse(Buffer.concat(chunks)), newId: 'e2e' });
        }
        return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(board));
      }
      const file = pathname === '/' ? 'index.html' : pathname.slice(1);
      if (!/^(?:index\.html|web-assets\/[\w.-]+\.(?:js|css))$/.test(file)) return res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': mime[extname(file)] }).end(await readFile(join(dist, file)));
    } catch (error) {
      if (!res.headersSent) res.writeHead(500);
      res.end(String(error));
    }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({ env });
    t.diagnostic(`Chromium ${browser.version()} | evidence: ${scratchRun}`);
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    page.setDefaultTimeout(5000);
    await page.goto(origin);
    await page.getByRole('checkbox', { name: 'Write the launch brief' }).waitFor();
    const picker = page.getByLabel('Web design');
    // Ledger is the default starter design (owner choice, 2026-12-10); the other three stay switchable.
    await page.locator('main[data-design="ledger"]').waitFor();
    assert.equal(await picker.inputValue(), 'ledger', 'A fresh web preview opens on the Ledger design');
    assert.deepEqual(await picker.locator('option').evaluateAll(options => options.map(option => option.value)),
      ['ledger', 'console', 'pinboard', 'original']);
    const failures = [];
    // The default Board look shows as "Design palette (web)" in every design except Original.
    const ledgerRows = [['glass', 'Design palette (web)', 'Dark (design palette)'], ['light', 'Clean light', 'Light'], ['bold', 'Neo-brutalist', 'Bold'], ['pastel', 'Soft pastel', 'Pastel']]
      .flatMap(([look, button, name]) => [
        ['ledger', look, button, 'progress', `Ledger ${name} progress fill vs track`],
        ['ledger', look, button, 'input', `Ledger ${name} input border vs surround`],
      ]);
    for (const [design, look, button, part, label] of [
      ...ledgerRows,
      ['pinboard', 'bold', 'Neo-brutalist', 'progress', 'Pinboard Bold progress fill vs track'],
      ['original', 'glass', 'Dark glass', 'input', 'Original Dark input border vs surround'],
      ['original', 'light', 'Clean light', 'input', 'Original Light input border vs surround'],
      ['original', 'pastel', 'Soft pastel', 'input', 'Original Pastel input border vs surround'],
    ]) {
      await picker.selectOption(design);
      await page.getByRole('button', { name: button, exact: true }).click();
      await page.locator(`main[data-design="${design}"][data-look="${look}"]`).waitFor();
      const [foreground, background] = part === 'progress'
        ? await page.getByRole('progressbar', { name: 'Board progress' }).evaluate(track => {
          const fill = track.firstElementChild;
          if (fill.offsetWidth <= 0 || fill.offsetWidth >= track.clientWidth) throw new Error('Expected a partially filled progress bar');
          return [getComputedStyle(fill).backgroundColor, getComputedStyle(track).backgroundColor];
        })
        : await page.getByLabel('New task', { exact: true }).evaluate(input => {
          let surround = input.parentElement;
          while (getComputedStyle(surround).backgroundColor === 'rgba(0, 0, 0, 0)') surround = surround.parentElement;
          return [getComputedStyle(input).borderTopColor, getComputedStyle(surround).backgroundColor];
        });
      await page.screenshot({ path: join(scratchRun, `${design}-${look}-${part}.png`), fullPage: true });
      const [dark, light] = [luminance(foreground), luminance(background)].sort((a, b) => a - b);
      const ratio = (light + 0.05) / (dark + 0.05);
      const result = `${label}: ${ratio.toFixed(2)}:1 (${foreground} vs ${background})`;
      t.diagnostic(result);
      if (ratio < minimum) failures.push(result);
    }
    assert.equal(failures.length, 0, `Expected ≥${minimum}:1 in each targeted state:\n${failures.join('\n')}`);
  } finally {
    try { await browser?.close(); }
    finally { await new Promise(resolve => server.close(resolve)); }
  }
});
