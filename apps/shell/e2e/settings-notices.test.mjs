import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { launchChromium } from './browser.mjs';

const shellRoot = fileURLToPath(new URL('../', import.meta.url));
const bundle = await build({
  stdin: {
    resolveDir: shellRoot,
    contents: `
      import { act, createElement } from 'react';
      import { createRoot } from 'react-dom/client';
      import { publishSettingsRefresh } from '@jini-ai/admin/shell/lib/settings-refresh-bus';
      import { useChatEditSettings, useLocalAccessSettings } from './src/composition/slices/settings.hooks';
      import * as api from './src/shared/api';
      import { useCloudflarePages, useShippingConnections } from '../../features/shipping/src/react/hooks';
      window.IS_REACT_ACT_ENVIRONMENT = true;
      window.probe = { act, publishSettingsRefresh, invoke: api.invoke, mount(name, ...args) {
        const useHook = { chat: useChatEditSettings, access: useLocalAccessSettings, pages: useCloudflarePages, github: useShippingConnections }[name];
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
  const browser = await launchChromium();
  t.after(() => browser.close());
  const page = await browser.newPage();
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
    await until(() => window.probe.state.error);
    const firstNotice = window.probe.state.error;
    await act(() => dispatchEvent(new Event('focus')));
    await until(() => loads === 1);
    const recovered = { error: window.probe.state.error, enabled: window.probe.state.enabled };
    await act(() => window.probe.state.change(true));
    const loadsBeforeFocus = loads;
    await act(() => dispatchEvent(new Event('focus')));
    await until(() => loads > loadsBeforeFocus);
    return { firstNotice, recovered, save: window.probe.state.error };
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
        notices.push(feature === 'github' ? window.probe.state.errors.github : window.probe.state.error);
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
