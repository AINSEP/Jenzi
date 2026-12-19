import assert from 'node:assert/strict';

export function shellTools({ url, sessionHeaders }) {
  async function request(tool, input, accept = 'application/json', signal) {
    return fetch(url + '/api/tools/call', { method: 'POST',
      headers: { ...sessionHeaders(), origin: url, 'content-type': 'application/json', accept, 'sec-fetch-site': 'same-origin' }, body: JSON.stringify({ tool, input }), signal });
  }
  async function call(tool, input) {
    const response = await request(tool, input);
    const body = await response.json();
    assert.equal(response.status, 200, tool + ': ' + JSON.stringify(body).slice(0, 500));
    return body;
  }
  return { request, call };
}

export async function observeReply(tab, target) {
  const marker = target ? 'jenzi-fixture-reply:' + target + ':' : null;
  const reply = marker && tab.waitForEvent('console', {
    predicate: message => message.type() === 'debug' && message.text().startsWith(marker),
    timeout: 30_000,
  }).then(message => message.text().slice(marker.length));
  void reply?.catch(() => {});
  // Deliver the terminal frame to Playwright before the renderer can navigate
  // or Jini can cancel the upstream fetch after seeing the same frame.
  await tab.evaluate(marker => {
    const original = window.fetch;
    // The eval harness also reads the reply directly from the page.
    window.__fixtureReply = new Promise((resolve, reject) => {
      window.fetch = async (...args) => {
        const response = await original(...args);
        if (!response.body || !response.headers.get('content-type')?.startsWith('text/event-stream')
            || typeof args[1]?.body !== 'string' || JSON.parse(args[1].body).tool !== 'agent.reply.follow') return response;
        window.fetch = original;
        const signal = args[1]?.signal;
        signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        const decoder = new TextDecoder();
        let text = '';
        let delivered = false;
        const deliver = () => {
          if (delivered) return;
          delivered = true;
          if (marker) console.debug(marker + text);
          resolve(text);
        };
        const body = response.body.pipeThrough(new TransformStream({
          transform(chunk, controller) {
            text += decoder.decode(chunk, { stream: true });
            // The server can put a replay cursor on the line before the event field.
            if (/(?:^|\n)event: end\n[^\n]*\n\n/.test(text)) deliver();
            controller.enqueue(chunk);
          },
          flush() {
            text += decoder.decode();
            deliver();
          },
        }));
        return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
      };
    });
    void window.__fixtureReply.catch(() => {});
  }, marker);
  return { reply };
}

export function parseEvents(text) {
  return text.split('\n\n').flatMap(block => {
    const kind = /^event: (.+)$/m.exec(block)?.[1];
    const data = /^data: (.+)$/m.exec(block)?.[1];
    return data ? [{ kind, data: JSON.parse(data) }] : [];
  });
}

// Desktop fixtures already control the authorized window. Keep their calls in that window.
export function pageTool(page, tool, input) {
  return page.evaluate(async body => {
    const response = await fetch('/api/tools/call', { method: 'POST', headers: { 'content-type': 'application/json' }, body });
    if (!response.ok) throw new Error(await response.text());
    return response.json();
  }, JSON.stringify({ tool, input }));
}
