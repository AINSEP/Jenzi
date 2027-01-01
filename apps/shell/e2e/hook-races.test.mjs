// jini-first: glue — mount the shell's actual React hooks with controlled host responses.
import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { build } from 'esbuild';
import { launchChromium } from './chromium.mjs';

let browser, script;
before(async () => {
  const result = await build({
    stdin: { resolveDir: import.meta.dirname, contents: `
      import { act, createElement, useLayoutEffect } from 'react';
      import { createRoot } from 'react-dom/client';
      import { usePhoneReport } from '../src/app/hooks.ts';
      import { bindScopedThread } from '../../../features/chat/src/react/hooks.ts';
      import { useStore } from '../../../features/store-publishing/src/react/hooks.ts';
      import { usePhonePreview } from '../../../features/preview/src/react/phone-preview.hooks.ts';
      import { useLivePreview } from '../../../features/preview/src/react/preview.hooks.ts';
      window.IS_REACT_ACT_ENVIRONMENT = true;
      const root = createRoot(document.body);
      Object.assign(window, { act, createElement, useLayoutEffect, usePhoneReport, bindScopedThread,
        useStore, usePhonePreview, useLivePreview, mount: (Panel, props) =>
          act(async () => root.render(createElement(Panel, props))) });
    ` },
    bundle: true, write: false, jsx: 'automatic', loader: { '.css': 'empty' },
  });
  script = result.outputFiles[0].text;
  browser = await launchChromium();
});
after(() => browser?.close());

async function shellPage(t) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route('**/*', route => route.fulfill({ contentType: 'text/html', body: '<body></body>' }));
  await page.goto('https://shell.test/');
  page.on('pageerror', error => console.error(error.message));
  await page.addScriptTag({ content: script });
  return page;
}

test('a late draft failure stays out of the newly selected dock', async t => {
  const page = await shellPage(t);
  const result = await page.evaluate(async () => {
    let dock, opens = 0;
    function Panel({ id }) {
      dock = window.usePhoneReport(id, id, () => opens++);
      return null;
    }
    await window.mount(Panel, { id: 'first' });
    const pending = Promise.withResolvers();
    dock.draftTarget.current = () => pending.promise;
    const draft = dock.draftInChat('first', 'draft');
    await window.mount(Panel, { id: 'second' });
    await window.act(async () => { pending.reject(new Error('late')); await draft; });
    const stale = dock.draftFailure;
    dock.draftTarget.current = async () => { throw new Error('current'); };
    await window.act(() => dock.draftInChat('second', 'draft'));
    return { stale, current: dock.draftFailure, opens };
  });
  assert.equal(result.stale, undefined);
  assert.match(result.current, /DRAFT_NOT_ADDED/);
  assert.equal(result.opens, 2);
});

test('reopening an empty dock does not load a different window’s chat', async t => {
  const page = await shellPage(t);
  const result = await page.evaluate(async () => {
    let other = false, thread;
    const calls = [];
    const useThread = window.bindScopedThread({
      isAppId: () => true, statusOf: () => 200,
      async invoke(name) {
        calls.push(name);
        if (name === 'chat.list' && other) return [{ id: 'other', updatedAt: 1, messageCount: 1 }];
        return [];
      },
    });
    function Panel({ visible }) {
      thread = useThread('first', undefined, visible);
      return null;
    }
    await window.mount(Panel, { visible: true });
    const initial = calls.slice();
    await window.mount(Panel, { visible: false });
    other = true;
    await window.mount(Panel, { visible: true });
    return { initial, calls, active: thread.activeId, opening: thread.opening };
  });
  assert.ok(result.initial.includes('chat.list'));
  assert.deepEqual(result.calls, result.initial);
  assert.equal(result.active, null);
  assert.equal(result.opening, undefined);
});

test('refresh on the first commit cannot overlap the initial status read', async t => {
  const page = await shellPage(t);
  const calls = await page.evaluate(async () => {
    const pending = Promise.withResolvers();
    const requests = [];
    function Panel() {
      const store = window.useStore(({ action }) => { requests.push(action); return pending.promise; });
      return window.createElement('button', { disabled: store.busy, onClick: () => store.send('status') });
    }
    function FirstClick() {
      window.useLayoutEffect(() => document.querySelector('button').click(), []);
      return window.createElement(Panel);
    }
    await window.mount(FirstClick);
    await window.act(async () => pending.resolve({}));
    await window.mount(FirstClick);
    const initial = requests.slice();
    await window.act(async () => document.querySelector('button').click());
    return { initial, requests };
  });
  assert.deepEqual(calls.initial, ['status']);
  assert.deepEqual(calls.requests, ['status', 'status']);
});

test('a pending phone share attaches once when the old stream ends before its first frame', async t => {
  const page = await shellPage(t);
  const calls = await page.evaluate(async () => {
    const sessions = [];
    let stream;
    const host = { async startPhone(id, signal, lastGood, session) {
      sessions.push(session);
      return new ReadableStream({ start(controller) { stream = controller; } });
    } };
    function Panel({ session }) {
      window.usePhonePreview('first', host, false, 'preview', session);
      return null;
    }
    await window.mount(Panel, { session: 1 });
    await window.mount(Panel, { session: 2 });
    const before = sessions.slice();
    await window.act(async () => { stream.close(); });
    await window.mount(Panel, { session: 2 });
    return { before, sessions };
  });
  assert.deepEqual(calls.before, [1]);
  assert.deepEqual(calls.sessions, [1, 2]);
});

test('hiding before phone acknowledgement still retires the preview once', { timeout: 30000 }, async t => {
  const page = await shellPage(t);
  const result = await page.evaluate(async () => {
    const pending = Promise.withResolvers();
    const calls = [];
    const rendered = Promise.withResolvers();
    let renders = 0;
    const host = {
      async render() { rendered.resolve(); renders++; return { leaseVersion: 1, artifact: { key: 'web', html: '' } }; },
      async shown({ phone, visible }) {
        calls.push({ phone, visible });
        return phone ? pending.promise : {};
      },
    };
    function Panel({ phone }) {
      window.useLivePreview('first', { viewId: 'view', revision: 1 }, host, false, phone);
      return null;
    }
    await window.mount(Panel, { phone: true });
    await window.act(() => rendered.promise);
    await window.mount(Panel, { phone: false });
    await window.act(async () => pending.resolve({}));
    await window.mount(Panel, { phone: false });
    return { calls, renders };
  });
  assert.equal(result.renders, 1);
  assert.deepEqual(result.calls, [{ phone: true, visible: false }, { phone: false, visible: false }]);
});
