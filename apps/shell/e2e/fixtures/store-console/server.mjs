import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { isDeepStrictEqual } from 'node:util';
import { listenTcp } from '../../../server/port-plan.ts';
import { launchChromium } from '../../browser.mjs';
import { artifact, hash } from '../store-eas-worker.mjs';

/** The page cannot authorize itself. Its POST needs a one-use header injected by the trusted tab companion. */
export async function fakeConsoles(t, portPlan) {
  const pages = {
    '/play': await readFile(new URL('./play-console.html', import.meta.url)),
    '/apple': await readFile(new URL('./app-store-connect.html', import.meta.url)),
  };
  const writes = [];
  const grants = new Map();
  const tabs = new Map();
  const egress = [];
  const write = receipt => {
    if (writes.some(row => row.requestId === receipt.requestId)) throw new Error('Duplicate effect.');
    const outcome = receipt.effect === 'upload' ? 'processing' : receipt.effect === 'group' ? 'assigned' : 'draft';
    writes.push({ ...receipt, outcome });
  };
  const server = createServer((req, res) => {
    if (req.method === 'GET' && Object.hasOwn(pages, req.url)) {
      return res.writeHead(200, { 'Content-Type': 'text/html' }).end(pages[req.url]);
    }
    const nonce = req.headers['x-fixture-grant'];
    const allowed = grants.get(nonce);
    if (req.method !== 'POST' || !allowed || req.url !== '/draft' || req.headers.origin !== origin) return res.writeHead(403).end();
    grants.delete(nonce);
    write(allowed);
    return res.writeHead(200).end();
  });
  const lease = await portPlan.bind('agent bridge', port => listenTcp(server, port, '127.0.0.1'));
  const origin = 'http://127.0.0.1:' + lease.port;
  t.after(async () => {
    try {
      await new Promise((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
        server.closeAllConnections();
      });
    } finally { lease.release(); }
  });
  const browser = await launchChromium();
  t.after(() => browser.close());
  const context = await browser.newContext({ serviceWorkers: 'block' });
  await context.route('**/*', route => {
    if (new URL(route.request().url()).origin === origin) return route.continue();
    egress.push(new URL(route.request().url()).origin);
    return route.abort();
  });
  async function tabFor({ appId, store }) {
    const key = appId + store;
    if (!tabs.has(key)) {
      const play = store === 'google-play-publishing';
      const page = await context.newPage();
      await page.goto(origin + (play ? '/play' : '/apple'));
      const accountRef = play ? 'fixture-play' : 'fixture-apple';
      await page.evaluate(fields => {
        Object.assign(document.body.dataset, fields);
        document.querySelector('form').onsubmit = async event => {
          event.preventDefault();
          const response = await fetch('/draft', { method: 'POST' });
          document.querySelector('output').textContent = response.ok ? 'Saved' : 'Refused';
        };
      }, { appId, accountRef, pageRevision: randomUUID() });
      tabs.set(key, { page, tabId: randomUUID() });
    }
    return tabs.get(key);
  }
  async function inspect(scope, effect) {
    const { page, tabId } = await tabFor(scope);
    const data = await page.evaluate(() => ({ ...document.body.dataset }));
    return { origin: new URL(page.url()).origin, tabId, pageRevision: data.pageRevision, appId: data.appId,
      accountRef: data.accountRef, handoff: data.handoff === 'true', pending: [effect, ...(data.extra ? [data.extra] : [])] };
  }
  async function dispatch(plan, receipt) {
    const { page } = await tabFor(receipt);
    if (receipt.effect === 'manual') {
      const buffer = artifact(receipt, receipt.buildNumber);
      if (hash(buffer) !== plan.build.buildHash) throw new Error('Attachment changed.');
      await page.getByLabel('Signed AAB').setInputFiles({ name: 'signed.aab', mimeType: 'application/octet-stream', buffer });
    }
    const nonce = randomUUID();
    const endpoint = origin + '/draft';
    const attach = async route => {
      const req = route.request();
      if (req.method() !== 'POST' || req.frame() !== page.mainFrame() ||
          !isDeepStrictEqual(plan.tab, await inspect(receipt, receipt.effect))) return route.abort();
      return route.continue({ headers: { ...req.headers(), 'x-fixture-grant': nonce } });
    };
    grants.set(nonce, receipt);
    await page.route(endpoint, attach, { times: 1 });
    try {
      const response = page.waitForResponse(res => res.url() === endpoint, { timeout: 5000 });
      await page.getByRole('button', { name: receipt.effect === 'manual' ? 'Upload draft' : 'Assign internal testers' }).click();
      if (!(await response).ok()) throw new Error('Console refused action.');
    } finally { grants.delete(nonce); await page.unroute(endpoint, attach); }
  }
  return { origin, writes, write, inspect, browser: dispatch, tabFor, egress,
    read: async receipt => writes.find(row => row.requestId === receipt.requestId) ?? null,
    finishProcessing(receipt) {
      const row = writes.find(item => item.requestId === receipt.requestId && item.outcome === 'processing');
      if (!row) throw new Error('No matching upload.');
      row.outcome = 'processed';
    },
  };
}
