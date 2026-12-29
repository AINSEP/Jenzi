import { actionFixture } from './action-fixture.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { casePage } from './browser.mjs';

const shellRoot = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  stdin: {
    resolveDir: shellRoot,
    contents: `
      import { act, createElement, useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { publishSettingsRefresh } from '@jini-ai/admin/shell/lib/settings-refresh-bus';
      import { useChatEditSettings, useLocalAccessSettings } from './src/composition/slices/settings.hooks';
      import * as api from './src/shared/api';
      import { useCloudflarePages, useShippingConnections, useSourceDownload } from '../../features/shipping/src/react/hooks';
      import { useLivePreview } from '../../features/preview/src/react/preview.hooks';
      function useToggledPreview(host) {
        const [visible, setVisible] = useState(true);
        return { ...useLivePreview('app', { viewId: 'view', revision: 1 }, host, visible), setVisible };
      }
      import { useApps } from '../../features/apps/src/react/hooks';
      window.IS_REACT_ACT_ENVIRONMENT = true;
      window.probe = { act, publishSettingsRefresh, invoke: api.invoke, mount(name, ...args) {
        const useHook = { chat: useChatEditSettings, access: useLocalAccessSettings, pages: useCloudflarePages, preview: useToggledPreview, github: useShippingConnections, download: useSourceDownload, apps: useApps }[name];
        const root = createRoot(document.body.appendChild(document.createElement('main')));
        function Probe() { window.probe.state = useHook(...args, api.toolActionNotice); return null; }
        return act(() => root.render(createElement(Probe)));
      }, async until(done) {
        // Loads are not awaited by the hooks, so act alone can return before one arrives.
        const deadline = Date.now() + 5000;
        do await act(() => new Promise(resolve => setTimeout(resolve, 0)));
        while (!done() && Date.now() < deadline);
      } };
    `,
  },
  bundle: true,
  write: false,
});

async function probe(t, run, input) {
  const page = await casePage(t);
  await page.route('https://jenzi.test/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto('https://jenzi.test/');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  return page.evaluate(run, input);
}

for (const mode of ['locked', 'open']) {
  test(`Local access reconciles after a change to ${mode}`, async t => {
    const actual = await probe(t, async mode => {
      const { act, mount, publishSettingsRefresh, until } = window.probe;
      const previous = mode === 'locked' ? { mode: 'open' } : { mode: 'locked', mcpToken: 'previous' };
      const saved = mode === 'locked' ? { mode, mcpToken: 'current' } : { mode };
      const deferred = Promise.withResolvers();
      let session = previous;
      let reads = 0;
      let staleReadArrived = false;
      window.fetch = async (_url, { body, headers }) => {
        if (JSON.parse(body).tool === 'settings.local_access.session') {
          if (++reads === 2) return deferred.promise;
          return Response.json(session);
        }
        session = saved;
        return new Headers(headers).get('accept') === 'text/event-stream'
          ? new Response('event: result\ndata: ' + JSON.stringify(saved) + '\n\n')
          : Response.json(saved);
      };
      await mount('access');
      await until(() => window.probe.state.session);
      await act(() => publishSettingsRefresh(['local-access']));
      await until(() => reads === 2);
      await act(() => window.probe.state.change());
      await until(() => reads === 3 && window.probe.state.session.mode === mode);
      await act(() => { deferred.resolve({ ok: true, json: async () => { staleReadArrived = true; return previous; } }); });
      await until(() => staleReadArrived);
      return { session: window.probe.state.session, reads };
    }, mode);
    assert.deepEqual(actual.session, mode === 'locked' ? { mode, mcpToken: 'current' } : { mode });
    assert.equal(actual.reads, 3);
  });
}

test('Chat permissions clears a recovered read notice and retains a save notice', async t => {
  const actual = await probe(t, async () => {
    const { act, mount, until } = window.probe;
    let first = true;
    let loads = 0;
    window.fetch = async (_url, { body }) => {
      if (JSON.parse(body).tool === 'settings.chat_edits.set') throw new TypeError('transport detail');
      if (first) { first = false; throw new TypeError('transport detail'); }
      return { ok: true, status: 200, json: async () => { loads++; return { enabled: false }; } };
    };
    await mount('chat');
    await until(() => window.probe.state.readError);
    const firstNotice = window.probe.state.readError;
    await act(() => dispatchEvent(new Event('focus')));
    await until(() => loads === 1);
    const recovered = { error: window.probe.state.readError, enabled: window.probe.state.enabled };
    await act(() => window.probe.state.change(true));
    const loadsBeforeFocus = loads;
    await act(() => dispatchEvent(new Event('focus')));
    await until(() => loads > loadsBeforeFocus);
    return { firstNotice, recovered, save: window.probe.state.writeError };
  });
  assert.deepEqual(actual.recovered, { error: undefined, enabled: false });
  assert.match(actual.firstNotice, /chat permissions.*\[NETWORK_ERROR\]/i);
  assert.equal(actual.save, 'Could not change chat permissions. [NETWORK_ERROR]');
});

for (const feature of ['chat', 'pages', 'github']) {
  test(`${feature} save displays safe request notices`, async t => {
    const actual = await probe(t, async feature => {
      const { act, invoke, mount, until } = window.probe;
      const incident = 'ERR-1234-abcd-5678-ef90';
      let failure;
      window.fetch = async (_url, { body }) => {
        if (JSON.parse(body).tool === 'settings.chat_edits.get') return Response.json({ enabled: false });
        if (failure === 'offline') throw new TypeError('transport detail');
        if (failure === 'malformed') return new Response('invalid JSON');
        return Response.json({ error: 'Change could not be saved. (error ' + incident + ')',
          code: 'SAVE_CONFLICT', errorId: incident }, { status: 409 });
      };
      await mount(feature, {
        connection: async () => ({ writable: true, targets: [] }),
        save: input => invoke('shipping.cloudflare_save', { id: 'fixture', ...input }),
        listCredentials: async () => ({ credentials: [] }),
        createCredential: ({ connection }) => invoke('shipping.credential_save', { id: 'fixture', ...connection }),
      });
      if (feature === 'chat') await until(() => window.probe.state.enabled === false);
      const save = {
        chat: () => window.probe.state.change(true),
        pages: () => window.probe.state.save(document.createElement('form')),
        github: () => window.probe.state.save('github'),
      }[feature];
      if (feature === 'github') await act(() => window.probe.state.setDraft('github', 'fixture/repository'));
      const notices = [];
      for (failure of ['offline', 'malformed', 'coded']) {
        await act(save);
        const { errors, error, writeError } = window.probe.state;
        notices.push(feature === 'github' ? errors.github : feature === 'chat' ? writeError : error);
      }
      return notices;
    }, feature);
    const label = {
      chat: 'Could not change chat permissions.',
      pages: 'Could not save Cloudflare Pages settings.',
      github: 'GitHub could not verify the repository.',
    }[feature];
    assert.deepEqual(actual.slice(0, 2), [label + ' [NETWORK_ERROR]', label + ' [INVALID_RESPONSE]']);
    assert.match(actual[2], /SAVE_CONFLICT/);
    assert.equal(actual[2].match(/ERR-1234-abcd-5678-ef90/g)?.length, 1);
  });
}

test('source download displays safe request notices', async t => {
  const actual = await probe(t, async () => {
    const { act, invoke, mount } = window.probe;
    const incident = 'ERR-1234-abcd-5678-ef90';
    let failure;
    window.fetch = async () => {
      if (failure === 'offline') throw new TypeError('transport detail');
      return Response.json({ error: 'The ZIP could not be prepared. (error ' + incident + ')',
        code: 'DOWNLOAD_CONFLICT', errorId: incident }, { status: 409 });
    };
    await mount('download', () => invoke('shipping.download', { id: 'fixture' }));
    const notices = [];
    for (failure of ['offline', 'coded']) {
      await act(() => window.probe.state.start());
      notices.push(window.probe.state.error);
    }
    return notices;
  });
  assert.equal(actual[0], 'Could not download the source ZIP. [NETWORK_ERROR]');
  assert.match(actual[1], /DOWNLOAD_CONFLICT/);
  assert.equal(actual[1].match(/ERR-1234-abcd-5678-ef90/g)?.length, 1);
});

for (const feature of ['apps', 'pages']) {
  test(`${feature} can be loaded again after a failed load`, async t => {
    const actual = await probe(t, async feature => {
      const { act, mount, until } = window.probe;
      let reads = 0;
      const load = async () => {
        if (++reads === 1) throw new Error('Could not load.');
        return feature === 'apps' ? [] : { writable: true, targets: [] };
      };
      await mount(feature, feature === 'apps' ? { port: { list: load }, openApp() {}, route: '/apps' } : { connection: load });
      const failure = () => feature === 'apps' ? window.probe.state.loadError : window.probe.state.error;
      await until(failure);
      const shown = !!failure();
      await act(() => window.probe.state[feature === 'apps' ? 'refresh' : 'retry']());
      await until(() => reads === 2 && !failure());
      return { shown, reads, cleared: !failure() };
    }, feature);
    assert.deepEqual(actual, { shown: true, reads: 2, cleared: true });
  });
}

test('a preview hidden before a server restart is confirmed again when shown', async t => {
  const confirmed = await probe(t, async () => {
    const { act, mount, until } = window.probe;
    let version = 4;
    const shown = [];
    await mount('preview', {
      render: async () => ({ artifact: { key: 'build', html: '' }, leaseVersion: ++version }),
      renderFailure: String,
      shown: async input => { if (input.visible) shown.push(input.leaseVersion); return {}; },
    });
    await until(() => window.probe.state.artifact);
    await act(() => window.probe.state.loaded('build'));
    await until(() => shown.length === 1);
    await act(() => window.probe.state.setVisible(false));
    version = 0; // A restarted server counts from the start.
    await act(() => window.probe.state.setVisible(true));
    await until(() => shown.length === 2);
    return shown;
  });
  assert.deepEqual(confirmed, [5, 1]);
});

test('browser tool failures preserve upstream status and nested error details', { timeout: 90_000 }, async t => {
  const fixture = await actionFixture(t, { sandbox: true });
  const tab = await fixture.page('/settings');
  let body = { status: 403, json: { error: { code: 'TOOL_REFUSED', message: 'The host refused this action.' } } };
  await tab.route('**/api/tools/call', route => route.request().postDataJSON()?.tool === 'apps.list'
    ? route.fulfill(body) : route.fallback());
  const request = () => tab.evaluate(async () => {
    const { invoke } = await import('/src/shared/api.ts');
    try { await invoke('apps.list', {}); return null; }
    catch (error) { return { status: error.status, code: error.code, message: error.message }; }
  });
  const refused = await request();
  body = { status: 503, contentType: 'text/plain', body: 'Temporary service failure' };
  const malformed = await request();
  assert.deepEqual([refused, malformed], [
    { status: 403, code: 'TOOL_REFUSED', message: 'The host refused this action.' },
    { status: 503, code: 'INVALID_RESPONSE', message: 'The action failed.' },
  ]);
});
