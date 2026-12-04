import { createServer } from 'node:http';
import { connect } from 'node:net';
import { describe, expect, it } from 'vitest';

import {
  resolveAdminDevOrigin,
  resolveNodeRequestHostname,
  resolveAdminProxyPath,
  registerAdminUpgradeProxy,
  stripHopByHopHeaders,
} from '../src/admin-routes.ts';

describe('Admin project proxy contract', () => {
  it('accepts only an explicit loopback HTTP origin', () => {
    expect(resolveAdminDevOrigin(undefined)).toBeNull();
    expect(resolveAdminDevOrigin(' http://localhost:5373 ')?.origin).toBe('http://localhost:5373');
    expect(resolveAdminDevOrigin('http://127.0.0.1:5373')?.origin).toBe('http://127.0.0.1:5373');
    const ipv6 = resolveAdminDevOrigin('http://[::1]:5373');
    expect(ipv6?.origin).toBe('http://[::1]:5373');
    expect(resolveNodeRequestHostname(ipv6!)).toBe('::1');
    expect(() => resolveAdminDevOrigin('https://example.com')).toThrow(/loopback/);
    expect(() => resolveAdminDevOrigin('not a url')).toThrow(/valid URL/);
  });

  it('normalizes the bare Admin route to Vite’s configured base', () => {
    expect(resolveAdminProxyPath('/admin')).toBe('/admin/');
    expect(resolveAdminProxyPath('/admin?tab=pages')).toBe('/admin/?tab=pages');
    expect(resolveAdminProxyPath('/admin/assets/app.js')).toBe('/admin/assets/app.js');
  });

  it('does not relay connection-specific response headers', () => {
    expect(stripHopByHopHeaders({
      connection: 'keep-alive',
      'content-type': 'text/html',
      'x-jenzi-test': 'yes',
    })).toEqual({
      'content-type': 'text/html',
      'x-jenzi-test': 'yes',
    });
  });

  it('closes non-Admin upgrade sockets instead of leaving them open forever', async () => {
    const server = createServer();
    registerAdminUpgradeProxy(server, 'http://127.0.0.1:5373');
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') throw new Error('test server did not bind');

    try {
      await new Promise<void>((resolve, reject) => {
        const socket = connect(address.port, '127.0.0.1');
        const timeout = setTimeout(() => {
          socket.destroy();
          reject(new Error('non-Admin upgrade socket stayed open'));
        }, 1_000);
        socket.on('connect', () => {
          socket.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n');
        });
        socket.on('error', (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ECONNRESET') reject(error);
        });
        socket.on('close', () => {
          clearTimeout(timeout);
          resolve();
        });
      });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    }
  });
});
