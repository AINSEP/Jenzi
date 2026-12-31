import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { createNoopObservabilityPort } from '@jini-ai/core/contracts/observability';
import { timedClients } from '../server/composition/call-timings.ts';
import { assetFiles } from '../server/asset-sources.ts';

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x80, 0xfe, 0xff, 0xd9]);
const signal = new AbortController().signal;

/** Jini's real policy and redirect handling, with no network: only name resolution and the socket are stubbed. */
function ports(routes: Record<string, { status?: number; headers?: Record<string, string>; body?: Buffer }>,
  addresses: Record<string, string> = {}) {
  const requested: string[] = [];
  return { requested, value: {
    dns: { resolve: async ({ hostname }: { hostname: string }) => [addresses[hostname] ?? '93.184.216.34'] },
    clock: { nowMs: () => Date.now(), timeoutSignal: ({ timeoutMs }: { timeoutMs: number }) => AbortSignal.timeout(timeoutMs) },
    transport: { requestPinned: async ({ request }: { request: { url: string } }) => {
      requested.push(request.url);
      const { status = 200, headers = {}, body = Buffer.alloc(0) } = routes[request.url] ?? { status: 404 };
      return { status, headers, bodyText: '', bodyBytes: body };
    } },
  } };
}

test('a URL saves the exact bytes, following a redirect', async () => {
  const net = ports({ 'https://images.example/photo': { status: 302, headers: { location: 'https://cdn.example/photo.jpg' } },
    'https://cdn.example/photo.jpg': { headers: { 'content-type': 'image/jpeg' }, body: jpeg } });
  const port = createNoopObservabilityPort({});
  const trackOutboundCall = vi.fn(port.trackOutboundCall);
  const trackClient = timedClients({ ...port, trackOutboundCall });
  const files = await assetFiles({ 'assets/photo.jpg': { url: 'https://images.example/photo' } }, { signal, ports: net.value, trackClient });
  expect(Buffer.from(files['assets/photo.jpg']!)).toEqual(jpeg);
  expect(trackOutboundCall).toHaveBeenCalledWith({ method: 'GET', url: 'https://images.example/photo' });
});

test('a private address is refused, first or after a redirect', async () => {
  const net = ports({ 'https://images.example/photo': { status: 302, headers: { location: 'https://internal.example/secret' } } },
    { 'internal.example': '127.0.0.1' });
  for (const url of ['https://internal.example/secret', 'https://images.example/photo']) {
    await expect(assetFiles({ 'assets/photo.jpg': { url } }, { signal, ports: net.value })).rejects.toThrow(/^assets\/photo\.jpg: /);
  }
  expect(net.requested).toEqual(['https://images.example/photo']);
});

test('a web page is not saved as an image', async () => {
  const net = ports({ 'https://images.example/page': { headers: { 'content-type': 'text/html' }, body: Buffer.from('<!DOCTYPE html><p>No</p>') } });
  await expect(assetFiles({ 'assets/photo.jpg': { url: 'https://images.example/page' } }, { signal, ports: net.value }))
    .rejects.toThrow('assets/photo.jpg: That address returned a web page');
});

test('a reply that is not an image is refused under an image name', async () => {
  const body = Buffer.from('{"error":"quota exceeded"}');
  const net = ports({ 'https://images.example/api': { headers: { 'content-type': 'application/json' }, body } });
  for (const path of ['assets/photo.jpg', 'assets/icon.ico', 'assets/logo.svg']) {
    await expect(assetFiles({ [path]: { url: 'https://images.example/api' } }, { signal, ports: net.value }))
      .rejects.toThrow(`${path}: That address did not return an image`);
  }
  const saved = await assetFiles({ 'assets/data.json': { url: 'https://images.example/api' } }, { signal, ports: net.value });
  expect(Buffer.from(saved['assets/data.json']!)).toEqual(body);
});

test('a real AVIF or SVG saves, including an SVG that opens with a comment', async () => {
  const images = {
    'assets/photo.avif': Buffer.from('\0\0\0\x1cftypavif\0\0\0\0avifmif1miaf', 'latin1'),
    'assets/logo.svg': Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    'assets/drawn.svg': Buffer.from('<!-- exported -->\n<svg xmlns="http://www.w3.org/2000/svg"/>'),
  };
  for (const [path, body] of Object.entries(images)) {
    const net = ports({ 'https://images.example/file': { body } });
    const saved = await assetFiles({ [path]: { url: 'https://images.example/file' } }, { signal, ports: net.value });
    expect(Buffer.from(saved[path]!)).toEqual(body);
  }
});

test('a numbered name picks the right one of two same-named attachments', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-asset-source-'));
  try {
    const files = [1, 2].map(number => ({ name: `holiday.jpg (${number})`, path: join(dir, `upload-${number}`) }));
    for (const [index, { path }] of files.entries()) await writeFile(path, Buffer.from([0xff, 0xd8, 0xff, index]));
    for (const [index, { name }] of files.entries()) {
      const saved = await assetFiles({ 'assets/photo.jpg': { attachment: name } }, { signal, files });
      expect(Buffer.from(saved['assets/photo.jpg']!)).toEqual(Buffer.from([0xff, 0xd8, 0xff, index]));
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('an attachment gives its exact bytes and an unknown name lists what is attached', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-asset-source-'));
  try {
    const path = join(dir, 'upload');
    await writeFile(path, jpeg);
    const files = [{ name: 'holiday.jpg', path }];
    const saved = await assetFiles({ 'assets/photo.jpg': { attachment: 'holiday.jpg' } }, { signal, files });
    expect(Buffer.from(saved['assets/photo.jpg']!)).toEqual(jpeg);
    await expect(assetFiles({ 'assets/a.jpg': { attachment: 'holiday.jpg' }, 'assets/b.jpg': { attachment: 'other.jpg' } }, { signal, files }))
      .rejects.toThrow('assets/b.jpg: No attached file is named "other.jpg". Attached in this turn: "holiday.jpg".');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
