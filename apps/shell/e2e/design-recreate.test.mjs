import { proveTool } from '../../../development/ci/tool-evidence.mjs';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { actionFixture, toolOutput } from './action-fixture.mjs';

const title = 'A little more outside';
const html = (heading, color) => `<base href="https://no-fetch.invalid/"><style>
  body{background:#e8efde;color:#18342a}.hero{min-height:1600px;padding:35px 24px;box-sizing:border-box}
  .eyebrow{letter-spacing:.18em;font-size:11px;font-weight:700}h1{font: bold 54px/1 Georgia;margin:22px 0 14px}
  .card{background:${color};color:white;padding:30px 23px;border-radius:21px;margin:25px 0}
  button{background:#193c30;color:white;padding:12px 22px;border:0;border-radius:24px}
</style><main class="hero"><p class="eyebrow">FIELD NOTES / WEEKEND GUIDE</p><h1>${heading}</h1>
<p>Three ways to spend a slower Saturday.</p><section class="card"><h2>01 · Take the long way</h2>
<p>A trail, a thermos, and no particular hurry.</p></section><button>Explore the guide</button></main>`;

test('a dropped PNG or JPEG becomes an editable screen the agent can capture', { timeout: 190_000 }, async t => {
  const { call, page, turn } = await actionFixture(t);
  const { id } = await call('apps.create', { name: 'Field Notes', platform: 'react' });
  const { id: boardId } = await call('design.board.create', { id, title: 'Weekend guide' });
  const tab = await page('/design?app=' + id + '&board=' + boardId);
  const csp = [];
  tab.on('console', msg => { if (/content security policy|violates.*policy|base-uri/i.test(msg.text())) csp.push(msg.text()); });
  tab.on('pageerror', error => t.diagnostic(String(error)));
  const bytes = await tab.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 390;
    canvas.height = 640;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ece5d8'; ctx.fillRect(0, 0, 390, 640);
    ctx.fillStyle = '#2b4d3a'; ctx.fillRect(23, 265, 344, 175);
    ctx.fillStyle = '#18342a'; ctx.font = 'bold 16px sans-serif'; ctx.fillText('FIELD NOTES', 23, 56);
    ctx.font = 'bold 49px Georgia'; ctx.fillText('A little more', 23, 127); ctx.fillText('outside', 23, 183);
    ctx.font = '16px sans-serif'; ctx.fillText('A slower Saturday awaits.', 23, 228);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 24px Georgia'; ctx.fillText('01 · Take the long way', 47, 321);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const drop = tab.getByLabel('Reference image', { exact: true });
  await drop.waitFor({ timeout: 15_000 });
  const transfer = await tab.evaluateHandle(data => {
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(data), ch => ch.charCodeAt(0))], 'weekend-reference.png', { type: 'image/png' }));
    return dt;
  }, bytes);
  await drop.dispatchEvent('drop', { dataTransfer: transfer });
  await tab.getByRole('img', { name: 'weekend-reference.png' }).waitFor({ timeout: 15_000 });
  const [{ id: assetId, x, y }] = (await call('design.board.open', { id, boardId })).assets;
  const readImage = { toolId: 'design.image.read', input: { assetId }, read: true };
  const add = { toolId: 'design.screen.add', input: { boardId, frame: 'phone', title: 'Editable recreation', x: x + 432, y, html: html(title, '#2b4d3a') } };
  const { results: [image, added] } = await turn([readImage, add], id);
  assert.equal(image.isError, undefined);
  assert.deepEqual(image.content.find(block => block.type === 'image'), { type: 'image', mimeType: 'image/png', data: bytes });
  const screen = toolOutput(added, add.toolId);
  await tab.frameLocator('iframe[title="Editable recreation"]').getByRole('heading', { name: title }).waitFor({ timeout: 15_000 });
  const capture = { toolId: 'design.screen.capture', input: { screenId: screen.id }, read: true };
  const before = (await turn([capture], id)).results[0];
  const first = captureOutput(before, screen.revision);
  const update = { toolId: 'design.screen.update', input: { boardId, screenId: screen.id, revision: screen.revision, html: html('Go a little further', '#2b5272') } };
  const { results: [updated, after] } = await turn([update, capture], id);
  const revised = toolOutput(updated, update.toolId);
  assert.equal(revised.revision, screen.revision + 1);
  assert.notEqual(captureOutput(after, revised.revision)[0].data, first[0].data);
  const { results: [read] } = await turn([{ toolId: 'design.screen.read', input: { boardId, screenId: screen.id }, read: true }], id);
  assert.ok(!read.isError);
  assert.equal(read.structuredContent?.html, revised.html);
  assert.equal(read.structuredContent?.revision, revised.revision);
  assert.ok(read.content.some(block => block.type === 'image' && block.mimeType === 'image/png'));
  proveTool(t, 'design.image.read', 'workspace');
  proveTool(t, 'design.screen.capture', 'workspace');
  proveTool(t, 'design.screen.read', 'workspace');
  await tab.reload();
  const rebuilt = tab.frameLocator('iframe[title="Editable recreation"]');
  await rebuilt.getByRole('heading', { name: 'Go a little further' }).waitFor({ timeout: 15_000 });
  assert.equal(await rebuilt.locator('base').count(), 0);
  assert.equal((await call('design.screen.read', { id, boardId, screenId: screen.id })).contentHeight, 1600);
  assert.deepEqual(csp, []);
  await tab.screenshot({ path: resolve('ADS-memory/.local-artifacts/codex-jobs/jenzi-build-job3-evidence/design-board.png') });
  t.diagnostic('PNG bytes matched. Two PNG tiles at each revision. Reloaded phone height: 1600 CSS px.');
});

function captureOutput(result, revision) {
  assert.ok(!result.isError, JSON.stringify(result));
  const metadata = result.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
  assert.match(metadata, new RegExp('revision ' + revision + '\\b', 'i'));
  assert.match(metadata, /390\s*[×x]\s*1600/);
  const tiles = result.content.filter(block => block.type === 'image');
  assert.equal(tiles.length, 2);
  assert.ok(tiles.every(tile => tile.mimeType === 'image/png' && tile.data.startsWith('iVBORw0KGgo')));
  return tiles;
}
