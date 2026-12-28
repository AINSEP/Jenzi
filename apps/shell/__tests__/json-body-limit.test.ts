import { Readable } from 'node:stream';
import type { IncomingMessage } from 'node:http';
import { expect, it } from 'vitest';
import { readJson } from '../server/api.ts';
import { routeHost } from '../server/daemon-http.ts';

it('reads an ordinary API body over 512,000 bytes', async () => {
  const text = 'x'.repeat(600_000);
  const request = Readable.from([Buffer.from(JSON.stringify({ text }))]) as unknown as IncomingMessage;
  await expect(readJson(request)).resolves.toEqual({ text });
  expect(routeHost(() => 0, {} as Parameters<typeof routeHost>[1]).jsonBodyMaxBytes).toBe(64 * 1024 * 1024);
});
