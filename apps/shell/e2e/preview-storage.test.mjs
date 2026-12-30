import { bindShellSession } from '../server/browser-session.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { chromium } from 'playwright';
import { startShell } from '../server/start.mjs';
import { unseal } from './action-fixture.mjs';
import { sandboxShell } from './sandbox-shell.mjs';

const state = `
const key = 'fixture-data';
function read() {
  try { return JSON.parse(localStorage.getItem(key)) ?? { items: [], dark: false }; }
  catch { return { items: [], dark: false }; }
}
const initial = read(); // Even module-scope reads must see the saved state.
function useNotes() {
  const [data, setData] = useState(initial);
  const [label, setLabel] = useState('');
  function save(next) {
    try { localStorage.setItem(key, JSON.stringify(next)); } catch {}
    setData(next);
  }
  return { data, label, setLabel, add: () => { save({ ...data, items: [...data.items, label] }); setLabel(''); },
    toggle: () => save({ ...data, dark: !data.dark }) };
}
`;
const react = `
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
${state}
function App() {
  const a = useNotes();
  return <main><h1>Notes preview</h1><input aria-label="Item" value={a.label} onChange={e=>a.setLabel(e.target.value)}/>
    <button type="button" onClick={a.add}>Add item</button><button type="button" onClick={a.toggle}>Switch theme</button>
    <p>{a.data.dark ? 'Dark theme' : 'Light theme'}</p><ul>{a.data.items.map(item=><li key={item}>{item}</li>)}</ul></main>;
}
createRoot(document.getElementById('root')).render(<App/>);
`;

async function fixture(t) {
  const scratch = await mkdtemp(join(tmpdir(), 'jenzi-preview-storage-'));
  const data = join(scratch, 'workspace');
  const browserDir = join(scratch, 'browser');
  const port = Number(process.env.JENZI_PORT ?? 5421);
  const repoLocal = process.env.JENZI_E2E_REPO_LOCAL === '1';
  const isolated = repoLocal ? await sandboxShell(scratch) : undefined;
  let shell, context;
  t.after(async () => {
    try { await context?.close(); }
    finally {
      try { await shell?.close(); }
      finally {
        isolated?.restore();
        await unseal(scratch);
        await rm(scratch, { recursive: true, force: true });
      }
    }
  });
  const start = () => startShell({ defaultDataDir: data, port });
  const launch = async () => {
    // Reopen the same disk profile to verify storage survives a real browser restart.
    const browser = await chromium.launchPersistentContext(browserDir, { executablePath: process.env.JENZI_E2E_CHROMIUM });
    if (repoLocal) await browser.route('**/*', route => new URL(route.request().url()).origin === shell.url ? route.fallback() : route.abort());
    await bindShellSession(browser, shell);
    return browser;
  };
  shell = await start();
  context = await launch();
  async function call(tool, input) {
    const response = await fetch(shell.url + '/api/tools/call', {
      method: 'POST', headers: { ...shell.sessionHeaders(), origin: shell.url, 'content-type': 'application/json' }, body: JSON.stringify({ tool, input }),
    });
    const result = await response.json();
    assert.equal(response.status, 200, tool + ': ' + JSON.stringify(result).slice(0, 500));
    return result;
  }
  async function create(name, platform, files) {
    const { id } = await call('apps.create', { name, platform });
    if (files) {
      const { revision } = await call('workspace.read_source', { id });
      await call('workspace.write_files', { id, revision, files });
    }
    return id;
  }
  return {
    url: shell.url, call, create, page: () => context.newPage(),
    async reopen() {
      await context.close();
      await shell.close();
      shell = await start();
      context = await launch();
    },
  };
}

test('React Preview keeps an item and setting on reload and reopen, isolated from a second project', { timeout: 120_000 }, async t => {
  const f = await fixture(t);
  const files = { 'web/src/main.jsx': react };
  const id = await f.create('First notes', 'react', files);
  const preview = page => page.frameLocator('iframe[title="React app preview"]');
  const url = app => f.url + '/live-preview?app=' + app;
  let page = await f.page();
  const item = 'Note ' + id;
  await page.goto(url(id));
  await preview(page).getByRole('textbox', { name: 'Item' }).fill(item);
  await preview(page).getByRole('button', { name: 'Add item' }).click();
  await preview(page).getByRole('button', { name: 'Switch theme' }).click();
  await preview(page).getByText(item, { exact: true }).waitFor();
  await preview(page).getByText('Dark theme', { exact: true }).waitFor();

  async function savedIn(page, stage) {
    await preview(page).getByRole('heading', { name: 'Notes preview' }).waitFor();
    assert.equal(await preview(page).getByText(item, { exact: true }).count(), 1, `item disappears after ${stage}`);
    assert.equal(await preview(page).getByText('Dark theme', { exact: true }).count(), 1, `theme disappears after ${stage}`);
  }
  await page.reload();
  await savedIn(page, 'reload');
  await f.reopen();
  page = await f.page();
  await page.goto(url(id));
  await savedIn(page, 'closing and reopening the shell and browser');

  const other = await f.create('Second notes', 'react', files);
  await page.goto(url(other));
  await preview(page).getByText('Light theme', { exact: true }).waitFor();
  assert.equal(await preview(page).getByText(item, { exact: true }).count(), 0, 'Another project can read the first project’s item');
});
