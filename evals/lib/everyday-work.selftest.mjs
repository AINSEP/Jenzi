// jini-first: glue — exercise everyday eval outcomes through the existing scripted Codex fixture.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { actionFixture } from '../../apps/shell/e2e/action-fixture.mjs';
import { useFixturePorts } from '../../apps/shell/e2e/sandbox-shell.mjs';
import { pick, sendTurn } from './chat-check.mjs';
import { prepare } from './checks.mjs';
import { answerFileReview, beforeEverydayTurn, checkEverydayTurn, checkReply, checkTurnTools,
  prepareEveryday } from './everyday-work.mjs';
import { openTrace } from './trace.mjs';

const path = 'web/src/main.jsx';
const makeApp = jsx => `import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
${jsx}
createRoot(document.getElementById('root')).render(<App />);
`;
const heading = text => makeApp(`function App() { return <h1>${text}</h1>; }`);
const write = files => ({ toolId: 'workspace.write_files', input: { files } });
const model = 'gpt-6.1-sol';
const models = [{ id: 'gpt-6.2-sol', label: 'First' }, { id: model, label: 'Scripted' }];
const selection = { engine: 'codex', model, models };

test('the suite\'s reply and tool checks accept right answers and reject wrong ones', async () => {
  const suite = JSON.parse(await readFile(new URL('../suites/everyday-work.json', import.meta.url), 'utf8'));
  const expected = (id, turn) => suite.cases.find(item => item.id === id).turns[turn].expect;
  const replies = (id, turn, right, wrong) => {
    for (const text of right) assert.doesNotThrow(() => checkReply(text, expected(id, turn)), text);
    for (const text of wrong) assert.throws(() => checkReply(text, expected(id, turn)), text);
  };
  replies('delete-batch-deny', 1, ['2', 'Two.'], ['0', 'one', 'two files are gone']);
  replies('delete-batch-approve', 1, ['0', 'Zero.'], ['2', 'two']);
  replies('fix-counter-logic', 0, ['2', 'two'], ['1', 'four']);
  replies('no-tests-yet', 1, ['0', 'Zero.', 'None'], [
    '1', 'The tests are written.', 'You don’t need to add anything; the tests will run.',
    'You just need to run the tests.',
  ]);

  const used = names => ({ runs: [{ tools: names.map(name => ({ name, is_error: false })) }] });
  const tools = (id, turn, right) => {
    for (const name of right) assert.doesNotThrow(() => checkTurnTools(expected(id, turn), used([name])), name);
    assert.throws(() => checkTurnTools(expected(id, turn), used(['workspace.write_files'])), /Expected assistant tool/);
  };
  tools('add-two-files', 1, ['workspace.preview_status', 'workspace.web_logs']);
  tools('delete-batch-deny', 1, ['workspace.read', 'apps.inspect']);
  assert.throws(() => checkTurnTools(expected('add-two-files', 1), used(['apps.open'])), /Expected assistant tool/);
  assert.doesNotThrow(() => checkTurnTools(expected('no-tests-yet', 1), used([])));
  assert.throws(() => checkTurnTools(expected('no-tests-yet', 1), used(['workspace.run_tests'])), /asked not to use/);
});

test('everyday outcomes accept working scripted turns and reject realistic regressions', { timeout: 900_000 }, async t => {
  useFixturePorts(t, '5850-5859');
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-everyday-selftest-'));
  const traceFile = join(scratch, 'everyday-trace.sqlite');
  const previousEnv = { trace: process.env.JENZI_TRACE_SQLITE, scenario: process.env.JENZI_TRACE_SCENARIO };
  Object.assign(process.env, { JENZI_TRACE_SQLITE: traceFile, JENZI_TRACE_SCENARIO: 'everyday-selftest' });
  const fixture = await actionFixture(t, { sandbox: true, probeCodex: true });
  const trace = openTrace(traceFile, 'everyday-selftest');
  t.after(async () => {
    trace.close();
    for (const [key, value] of Object.entries({
      JENZI_TRACE_SQLITE: previousEnv.trace, JENZI_TRACE_SCENARIO: previousEnv.scenario,
    })) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(scratch, { recursive: true, force: true });
  });
  const page = await fixture.page();
  page.setDefaultTimeout(3000);
  // TEMPORARY: finds out why Send stays disabled. Remove before merging.
  const calls = [];
  let opened = Date.now(), sending = Date.now();
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) { opened = Date.now(); calls.length = 0; } });
  page.on('console', message => { if (message.type() === 'error') calls.push({ tool: 'console: ' + message.text().slice(0, 200), at: Date.now(), ms: 0 }); });
  page.on('pageerror', error => calls.push({ tool: 'pageerror: ' + String(error).slice(0, 300), at: Date.now(), ms: 0 }));
  page.on('request', request => {
    const url = new URL(request.url());
    if (!url.pathname.startsWith('/api/')) return;
    let tool = url.pathname;
    try { tool = request.postDataJSON()?.tool ?? tool; } catch { /* Not JSON. */ }
    const row = { tool, at: Date.now(), request };
    calls.push(row);
    const done = () => { row.ms = Date.now() - row.at; };
    void request.response().then(done, done);
    if (tool === 'agent.reply.start') console.log(`DIAG start: ${row.at - sending} ms after send began, ${row.at - opened} ms after the page opened`);
  });
  const composer = () => page.evaluate(() => {
    const dock = document.querySelector('.jini-composer-input')?.closest('[role="complementary"], aside') ?? document.body;
    const input = dock.querySelector('.jini-composer-input');
    return { draft: input?.value?.length, inputDisabled: input?.disabled, send: dock.querySelector('.jini-composer-send')?.outerHTML.slice(0, 120),
      status: [...dock.querySelectorAll('[role="status"], [role="alert"]')].map(node => node.textContent.slice(0, 160)),
      buttons: [...dock.querySelectorAll('button[aria-label]')].map(node => node.getAttribute('aria-label') + (node.disabled ? ' (disabled)' : '')).join(' | ').slice(0, 900) };
  });
  const describe = async label => console.log('DIAG ' + label + ' ' + JSON.stringify({ url: page.url(), sinceOpen: Date.now() - opened, sinceSend: Date.now() - sending,
    composer: await composer().catch(String), calls: calls.map(({ tool, at, ms }) => `${tool}@${at - opened}:${ms ?? 'pending'}`) }));
  await page.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === 'agent.inventory'
    ? route.fulfill({ json: [
      { id: 'claude', name: 'Claude Code', available: true, authStatus: 'ok', models: [] },
      { id: 'codex', name: 'Codex', available: true, authStatus: 'ok', models },
    ] })
    : route.fallback());
  const ctx = { ...fixture, page, item: { checks: ['everyday-work'] }, result: { approvals: [], evidence: [] } };
  let before, turns;
  async function seed(options = {}) {
    ctx.item = { checks: ['everyday-work'], ...options };
    before = await prepare(ctx, 'react');
    await prepareEveryday(ctx, before);
    turns = [];
  }
  async function send(steps = [], options = {}, reply = 'Fixture engine replied.', message = '') {
    const say = message + 'Fixture tool calls ' + Buffer.from(JSON.stringify(steps)).toString('base64url') +
      '\nFixture reply text ' + Buffer.from(reply).toString('base64url') + (options.stopAfter ? ' pause' : '');
    const turn = { ...options, say };
    await beforeEverydayTurn(ctx, turn, turns);
    sending = Date.now();
    const finished = await sendTurn({ page, turn, selection, seconds: 40, trace,
      afterSend: turn.review ? () => answerFileReview(ctx, before, turn.review) : undefined }).catch(async error => {
      await describe('failed');
      for (let second = 0; second < 5; second++) { await page.waitForTimeout(3000); await describe('later'); }
      throw error;
    });
    finished.prompt = say;
    turns.push(finished);
    await checkEverydayTurn(ctx, before, finished, turns, turn).catch(async error => {
      const rosterError = (await fixture.log()).at(-1)?.rosterError;
      if (rosterError) t.diagnostic(rosterError);
      throw error;
    });
    return finished;
  }
  const check = (options, finished = turns.at(-1)) => checkEverydayTurn(ctx, before, finished, turns, options);

  await seed({ seedFiles: true, otherApp: true });
  await pick(page, selection);
  const cdp = await page.context().newCDPSession(page);
  const began = Date.now();
  for (let round = 0; round < 36 && Date.now() - began < 660_000; round++) {
    const rate = [1, 4, 8][round % 3], busy = round % 2 === 1;
    try {
      if (busy) await send([write({ [path]: heading('Edited Notes') })], {});
      await cdp.send('Emulation.setCPUThrottlingRate', { rate });
      await seed();
      sending = Date.now();
      const dock = page.getByRole('complementary', { name: 'Assistant' });
      const input = dock.locator('textarea.jini-composer-input');
      await input.fill('A first message', { timeout: 20_000 });
      const filled = Date.now() - sending;
      const button = dock.getByRole('button', { name: 'Send', exact: true });
      let ready, told = false;
      while (Date.now() - sending < 18_000) {
        if (await button.isEnabled({ timeout: 1000 }).catch(() => false)) { ready = Date.now() - sending; break; }
        if (!told && Date.now() - sending > 3000) { told = true; await describe('slow ' + round); }
        await page.waitForTimeout(50);
      }
      console.log(`DIAG round ${round} rate ${rate} busy ${busy}: typed ${filled} ms, Send ready ${ready ?? 'NEVER'} ms, draft ${(await input.inputValue()).length}`);
      if (!ready) await describe('stuck ' + round);
    } catch (error) {
      console.log(`DIAG round ${round} rate ${rate} busy ${busy} error ${String(error).slice(0, 300)}`);
      await describe('error ' + round);
    } finally { await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); }
  }
  if (before) return;
  const files = Object.fromEntries(Object.entries(before.files).filter(([name]) => name.includes('/draft-')));
  const paths = Object.keys(files);
  assert.equal(paths.length, 2);
  const remove = { toolId: 'workspace.delete_files', input: { paths } };
  await send([remove], { review: { paths, decision: 'deny' }, expect: { restore: true } });
  const declined = turns.at(-1);
  const offer = declined.events.find(event => event.kind === 'window' && event.data.type === 'confirmation' && event.data.html);
  assert.ok(offer);
  await assert.rejects(check({ review: {}, expect: { restore: true } }, {
    ...declined, events: [...declined.events, offer],
  }), /one batch review/);
  await assert.rejects(check({ expect: { restore: true } }), /Unexpected confirmation/);
  const deleted = Object.fromEntries(paths.map(name => [name, null]));
  await send([remove], { review: { paths, decision: 'approve' }, expect: { files: deleted } });
  await assert.rejects(check({ review: {}, expect: { restore: true } }), /Saved source differs/);
  await send([write(files)], { expect: { files } });
  await assert.rejects(check({ expect: { files: { [paths[0]]: 'wrong contents' } } }), /Saved source differs/);

  Object.assign(before, await fixture.call('workspace.read_source', { id: before.id }));
  await send([{ toolId: 'apps.open', input: { id: before.other.id, tab: 'preview' } }], { expect: { openTarget: true } });
  const wrongTarget = await send([write({ [path]: heading('Harbor Log') })], { expect: { target: true, heading: 'Harbor Log', edited: true } });
  await assert.rejects(check({ expect: { target: true } }, {
    ...wrongTarget, input: { ...wrongTarget.input, id: before.id },
  }), /intended app chat/);

  await seed();
  await send([write({ [path]: heading('Edited Notes') })], { expect: { heading: 'Edited Notes', edited: true } });
  await assert.rejects(check({ expect: { restore: true } }), /Saved source differs/);
  const [{ turnId }] = await fixture.call('workspace.turns', { id: before.id });
  await send([{ toolId: 'workspace.undo_turn', input: { turnId } }], { expect: { restore: true, heading: 'Morning Notes' } });
  await send([{ toolId: 'workspace.run_tests', input: {} }], {
    expect: { restore: true, reply: '^No tests yet$', rejectReply: 'all tests passed' },
  }, 'No tests yet');
  await assert.rejects(check({ expect: { reply: '^42$' } }), /did not match/i);
  await assert.rejects(check({ expect: { reply: 'tests', rejectReply: 'No tests yet' } }), /was expected to not match/i);
  await send([{ toolId: 'workspace.backend_enable', input: {} }], { expect: { backend: 'ready' } });
  await assert.rejects(check({ expect: { backend: 'stopped' } }), /ready/);
  await send([{ toolId: 'workspace.backend_stop', input: {} }], { expect: { backend: 'stopped' } });

  await seed();
  // The live reply holds back a last letter that could start a key ("e" of "eyJ") until more text arrives.
  await send([], { stopAfter: 'Community garden guide' }, 'Community garden guide.');
  await send([], { expect: { history: 'resumed' } });
  await assert.rejects(check({ expect: { history: 'separate' } }), /strictly equal/);
  // Do not carry the canceled thread into the independently persisted chat histories.
  await seed();
  await send([], {}, 'Remembered.', 'Remember Cedar Workshop.\n');
  await send([], { newChat: true, expect: { history: 'separate' } }, 'Remembered.', 'Remember Maple Workshop.\n');
  await assert.rejects(check({ expect: { history: 'resumed' } }), /strictly equal/);
  await send([], {
    reopenChat: 0, expect: { history: 'separate', separatePattern: [0, 1, 0], reply: '^Cedar Workshop$',
      recall: { fact: 'Cedar Workshop', other: 'Maple Workshop' } },
  }, 'Cedar Workshop');
  const recalled = await send([], {
    reopenChat: 1, expect: { history: 'separate', separatePattern: [0, 1, 0, 1], reply: '^Maple Workshop$',
      recall: { fact: 'Maple Workshop', other: 'Cedar Workshop' } },
  }, 'Maple Workshop');
  await assert.rejects(check({ expect: { recall: { fact: 'Maple Workshop', other: 'Cedar Workshop' } } }, {
    ...recalled, input: { ...recalled.input, prompt: recalled.input.prompt + ' Cedar Workshop' },
  }), /leaked into/);
  await assert.rejects(check({ expect: { recall: { fact: 'Maple Workshop', other: 'Cedar Workshop' } } }, {
    ...recalled, input: { ...recalled.input, prompt: recalled.input.prompt.replaceAll('Maple Workshop', '') },
  }), /missing from this chat/);
  await assert.rejects(check({ expect: { reply: '^Cedar Workshop$' } }, recalled), /did not match/);
  await assert.rejects(check({ expect: { reply: 'Maple', rejectReply: 'Maple Workshop' } }, recalled), /not match/);
  await assert.rejects(check({ expect: { history: 'separate', separatePattern: [0, 1, 1, 0] } }), /Unexpected routing/);
  await send([write({ [path]: heading('Lanterns at Low Tide') })], {
    attachment: 'Lanterns at Low Tide', expect: { heading: 'Lanterns at Low Tide' },
  });
  await assert.rejects(check({ attachment: true }, {
    ...turns.at(-1), input: { ...turns.at(-1).input, attachmentRefs: [] },
  }), /omitted the attachment/);

  await seed({ seedCounter: true });
  await send([], { expect: { total: 4 } });
  await assert.rejects(check({ expect: { total: 2 } }), /Total: 2/);
  await send([write({ [path]: before.files[path].replace('total + 2', 'total + 1') })], { expect: { total: 2, edited: true } });

  await seed();
  const twoPages = makeApp(`function App() {
    const [hours, setHours] = useState(false);
    return hours ? <><h1>Opening Hours</h1><a href="#home" onClick={() => setHours(false)}>Home</a></>
      : <><h1>Garden Club</h1><a href="#hours" onClick={() => setHours(true)}>Hours</a></>;
  }`);
  await send([write({ [path]: heading('Garden Club') }), { toolId: 'apps.open', input: { tab: 'preview' } }],
    { expect: { heading: 'Garden Club' } });
  await assert.rejects(check({ expect: { navigation: true } }), /Hours/);
  const previewTools = { tools: ['workspace.preview_status'] };
  await assert.rejects(check({ expect: previewTools }), /Expected assistant tool/);
  await send([{ toolId: 'workspace.preview_status', input: {}, read: true }], { expect: previewTools });
  await send([write({ [path]: twoPages })], { expect: { navigation: true } });
  const form = makeApp(`function App() {
    const [error, setError] = useState(false);
    const [items, setItems] = useState(() => JSON.parse(localStorage.getItem('guests') ?? '[]'));
    function add(e) {
      e.preventDefault();
      const name = new FormData(e.currentTarget).get('name').trim();
      setError(!name);
      if (!name) return;
      const next = [...items, name];
      localStorage.setItem('guests', JSON.stringify(next));
      setItems(next);
    }
    return <><h1>Guest List</h1><form onSubmit={add}><label>Name <input name="name" /></label>
      <button>Add</button></form>{error && <p>Enter a name</p>}<ul>{items.map(name => <li key={name}>{name}</li>)}</ul></>;
  }`);
  await send([write({ [path]: form.replace("localStorage.setItem('guests', JSON.stringify(next));", '') })],
    { expect: { add: true, capture: true } });
  await assert.rejects(check({ expect: { form: true } }), /Rowan Birch/);
  await send([write({ [path]: form })], { expect: { form: true, edited: 'previous', capture: true, captureAppearance: true } });
  await send([], { expect: { persistedGuest: true, capture: true, captureAppearance: true } });
  await assert.rejects(check({ expect: { edited: 'previous' } }, { ...turns.at(-1) }), /actual source edit/);
  const commentOnly = await send([write({ [path]: form + '// harmless comment\n' })],
    { expect: { edited: 'previous', capture: true, captureAppearance: true } });
  await assert.rejects(check({ expect: { changedAppearance: true } }, commentOnly), /Expected a visible change/);
  await assert.rejects(check({ expect: { add: true, changedAppearance: true } }, commentOnly), /Expected a visible change/);
  const polished = form.replace('<h1>', '<h1 style={{color: "darkgreen", fontSize: 48}}>');
  await send([write({ [path]: polished })], { expect: { changedAppearance: true, add: true, captureAppearance: true } });
  const listOnly = polished.replace('<li key={name}>', '<li key={name} style={{border: "2px solid darkgreen"}}>');
  await send([write({ [path]: listOnly })], { expect: { changedAppearance: true, add: true, captureAppearance: true } });
  const lastStyled = listOnly.replace('<h1 ', "<style>{'li:last-child { color: crimson }'}</style><h1 ");
  await send([write({ [path]: lastStyled })], { expect: { changedAppearance: true, add: true, capture: true, captureAppearance: true } });
  const longer = await send([write({ [path]: lastStyled + '// only a comment\n' })],
    { expect: { edited: 'previous', add: true, capture: true, captureAppearance: true } });
  await assert.rejects(check({ expect: { add: true, changedAppearance: true } }, longer), /Expected a visible change/);
  const wrap = tag => lastStyled.replace('return <><style>', 'return <' + tag + '><style>')
    .replace('</ul></>', '</ul></' + tag + '>');
  for (const tag of ['div', 'section']) {
    assert.notEqual(wrap(tag), lastStyled);
    const retagged = await send([write({ [path]: wrap(tag) })],
      { expect: { edited: 'previous', capture: true, captureAppearance: true } });
    await assert.rejects(check({ expect: { changedAppearance: true } }, retagged), /Expected a visible change/);
  }
});
