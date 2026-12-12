// The ONE shared harness for hand-check and chat-test scripts: bundled Chromium, auto-approved cards,
// per-turn timeouts, a hard watchdog and a browser shutdown that really exits. Do not write ad-hoc scratch scripts.
import fs from 'node:fs';
import path from 'node:path';
import { launchBrowser } from './browser.mjs';
import { repliesSince } from './db.mjs';

const CARD_FRAME = /mcp-ui-sandbox/;
const CANCEL = /cancel|deny|decline|reject|not now|no thanks/i;
const APPROVE = /^\s*(Confirm|Approve|Allow( once)?)\s*$/i;
// Soft failures (a page read that raced a re-render, a browser already closed) are recorded in result.json, never swallowed silently.
const harnessNotes = [];
const soft = (what, fallback) => (err) => { harnessNotes.push(`${what}: ${String(err?.message ?? err).split('\n')[0]}`); return fallback; };
const GONE = /approval is no longer available|declined or expired/i;

/** Click every approval card now showing. Cards are MCP-UI iframes; the primary button is named for the action ("Save signed copy"). */
export async function approveCard(page, { seen = new Map(), log = () => {} } = {}) {
  const clicked = [];
  for (const f of page.frames()) {
    const inCard = CARD_FRAME.test(f.url());
    const btn = inCard ? f.locator('button:visible').filter({ hasNotText: CANCEL }) : f.locator('button:visible').filter({ hasText: APPROVE });
    let n = 0;
    try { n = await btn.count(); } catch (err) { soft('frame went away while looking for a card button')(err); continue; }
    if (!n) {
      if (inCard) {
        const t = await f.locator('body').innerText().catch(soft('read card text', ''));
        if (/Approval granted/i.test(t) && !seen.has(`${f.url()}#granted`)) { seen.set(`${f.url()}#granted`, 1); clicked.push({ remembered: true }); log('card already granted (remembered grant)'); }
      }
      continue;
    }
    const key = `${f.url()}#${seen.size}`;
    if (!seen.has(key)) seen.set(key, Date.now());
    const upSec = Number(((Date.now() - seen.get(key)) / 1000).toFixed(1));
    const label = (await btn.first().innerText().catch(soft('read card button label', ''))).trim();
    try {
      await btn.first().click({ timeout: 3000 });
      clicked.push({ label, upSec, frame: inCard ? 'iframe' : 'main' });
      log(`approved "${label}" (card up ${upSec}s)`);
      seen.delete(key);
    } catch (e) { log(`approve click failed: ${e.message.slice(0, 80)}`); }
  }
  return clicked;
}

export async function startCheck({ port, outDir, dataDir, maxMinutes = 15, headless = true, baseUrl, log = (m) => console.log(m) }) {
  if (Number(port) === 5176) throw new Error('Refusing port 5176 (the owner\'s app).');
  fs.mkdirSync(outDir, { recursive: true });
  const b = await launchBrowser({ headless, log });
  const turns = [];
  let finished = false;
  const resultPath = path.join(outDir, 'result.txt');
  const watchdog = setTimeout(() => {
    try { fs.writeFileSync(resultPath, 'RESULT: BLOCKED-HARNESS (timeout)\n'); } catch (err) { soft('watchdog could not write result')(err); }
    try { b.server.process().kill('SIGKILL'); } catch (err) { soft('watchdog kill failed (already gone?)')(err); }
    console.error(harnessNotes.join('\n')); // keep the soft failures visible on stderr
    process.exit(2);
  }, maxMinutes * 60_000);
  const context = await b.browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  if (baseUrl || port) await page.goto(baseUrl ?? `http://localhost:${port}/`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  const seen = new Map();
  const box = () => page.getByPlaceholder(/Ask the assistant/).locator('visible=true').last();
  const chatText = () => page.locator('section.difm-chat:visible').last().innerText({ timeout: 2000 }).catch((err) => { soft('read chat section, using body')(err); return page.locator('body').innerText(); });
  const toolText = async () => {
    // Best effort: open each "Used N tools" disclosure and read it.
    const out = [];
    const heads = page.getByText(/^Used \d+ tools?/);
    const n = await heads.count().catch(soft('count tool disclosures', 0));
    for (let i = 0; i < n; i++) {
      const h = heads.nth(i);
      await h.click({ timeout: 1000 }).catch(soft('expand tool disclosure'));
      out.push(await h.locator('xpath=ancestor-or-self::*[self::details or @aria-expanded or contains(@class,"tool")][1]').innerText({ timeout: 1000 }).catch(soft('read tool disclosure', '')));
    }
    return out.filter(Boolean);
  };

  const chat = {
    async send(text, { turnTimeoutMs = 180_000 } = {}) {
      const t0 = Date.now();
      const turn = { prompt: text, ms: 0, approvals: [], toolCalls: [], reply: '', status: 'DONE' };
      turns.push(turn);
      if (!(await box().count())) { await page.keyboard.press('ControlOrMeta+k'); await page.waitForTimeout(1200); }
      const before = await chatText();
      const since = Date.now() - 1000;
      await box().fill(text);
      await box().press('Enter');
      let lastChange = Date.now(); let last = before; let sawBusy = false;
      for (;;) {
        await page.waitForTimeout(250);
        for (const a of await approveCard(page, { seen, log })) turn.approvals.push(a);
        const busy = (await page.getByRole('button', { name: 'Stop run' }).count().catch(soft('check stop button', 0))) > 0;
        if (busy) sawBusy = true;
        const now = await chatText();
        if (now !== last) { last = now; lastChange = Date.now(); }
        if (!busy && (sawBusy || Date.now() - t0 > 8000) && Date.now() - lastChange > 3000) break;
        if (Date.now() - t0 > turnTimeoutMs) { turn.status = 'BLOCKED-HARNESS (turn timeout)'; log(`turn timed out after ${turnTimeoutMs}ms`); break; }
      }
      turn.ms = Date.now() - t0;
      await toolText(); // expands every "Used N tools" disclosure so the calls are in the chat text
      const full = await chatText();
      const pageDiff = full.startsWith(before) ? full.slice(before.length).trim() : full;
      // Each expanded call starts with "Tool call ·", then the tool title, then its input and result/error.
      turn.toolCalls = pageDiff.split(/Tool call ·\s*/).slice(1).map((b) => b.replace(/\s+/g, ' ').trim().slice(0, 1500));
      // The reply is the LAST assistant message. With dataDir it is read from the chat database (exact); otherwise the page diff is a rough fallback.
      turn.replySource = 'page-diff';
      turn.reply = pageDiff;
      if (dataDir) {
        for (let i = 0; i < 12; i++) {
          const last = repliesSince({ dataDir, since }).at(-1);
          if (last?.content) { turn.reply = last.content.trim(); turn.replySource = 'chat-db'; break; }
          await page.waitForTimeout(250);
        }
      }
      if (GONE.test(pageDiff) && !turn.approvals.length) turn.status = 'BLOCKED-HARNESS (card expired before click)';
      return { reply: turn.reply, toolCalls: turn.toolCalls, approvals: turn.approvals, ms: turn.ms, status: turn.status };
    },
  };

  async function close() {
    await b.close();
  }
  async function finish({ exit = true } = {}) {
    if (finished) return; finished = true;
    clearTimeout(watchdog);
    const blocked = turns.some((t) => t.status.startsWith('BLOCKED'));
    fs.writeFileSync(path.join(outDir, 'result.json'), JSON.stringify({ blocked, turns, harnessNotes }, null, 2));
    fs.writeFileSync(resultPath, blocked ? 'RESULT: BLOCKED-HARNESS\n' : 'RESULT: DONE\n');
    await close();
    if (exit) process.exit(0);
  }
  return { page, chat, finish, close, approveCard: () => approveCard(page, { seen, log }) };
}
