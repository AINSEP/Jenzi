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

export async function observeReply(tab) {
  // Observe the terminal frame before Jini handles it and cancels the upstream fetch.
  await tab.evaluate(() => {
    const original = window.fetch;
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
        const body = response.body.pipeThrough(new TransformStream({
          transform(chunk, controller) {
            text += decoder.decode(chunk, { stream: true });
            if (/(?:^|\n\n)event: end\n[^\n]*\n\n/.test(text)) resolve(text);
            controller.enqueue(chunk);
          },
          flush() { resolve(text + decoder.decode()); },
        }));
        return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
      };
    });
  });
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
