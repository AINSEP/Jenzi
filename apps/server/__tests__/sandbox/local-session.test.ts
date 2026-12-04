/**
 * The driver exercised for real: a real directory, real child processes, a real listening port.
 *
 * Deliberately not mock-based. The E2B adapter is unit-tested against a plain object because a
 * real microVM needs credentials and a network; a local driver has no such excuse, and the parts
 * most likely to be wrong — process-group termination actually freeing the port, `teardown` not
 * deleting the user's files, the watcher not echoing our own writes — are precisely the parts a
 * fake would assert into existence.
 *
 * Not covered here, and stated rather than left to inference: `installDependencies` is not
 * exercised against the real npm registry (slow and network-dependent in a unit suite), so its
 * argv construction is verified and its end-to-end behaviour is not.
 */
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { SandboxOperationError } from '@jini-ai/sandbox/core';
import type { FileChangeEvent, PreviewTarget } from '@jini-ai/sandbox/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createLocalSandboxProvider } from '../../src/sandbox/local-provider.ts';
import type { LocalSandboxSession } from '../../src/sandbox/local-session.ts';

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls `getPreview` — the port's contract is one bounded check, so retrying is the caller's
 *  job, which makes this the caller doing its job. */
async function waitForPreview(session: LocalSandboxSession): Promise<PreviewTarget> {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    try {
      return await session.getPreview();
    } catch {
      await delay(100);
    }
  }
  throw new Error('preview never became reachable');
}

async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await delay(50);
  }
  return predicate();
}

let rootDir: string;
let session: LocalSandboxSession;

beforeEach(async () => {
  rootDir = await mkdtemp(path.join(tmpdir(), 'jenzi-sandbox-'));
  session = await createLocalSandboxProvider({ rootDir }).boot();
});

afterEach(async () => {
  await session.teardown();
  await rm(rootDir, { recursive: true, force: true });
});

describe('files', () => {
  it('round-trips text and binary content', async () => {
    const bytes = new Uint8Array([0x00, 0xff, 0x10, 0x80]);
    await session.mountFiles([
      { path: 'src/App.jsx', content: 'export default () => null\n' },
      { path: 'assets/logo.bin', content: bytes },
    ]);

    expect(new TextDecoder().decode(await session.readFile('src/App.jsx'))).toBe(
      'export default () => null\n',
    );
    expect([...(await session.readFile('assets/logo.bin'))]).toEqual([...bytes]);
  });

  it('creates intermediate directories', async () => {
    await session.mountFiles([{ path: 'a/b/c/deep.txt', content: 'x' }]);
    expect(existsSync(path.join(session.projectRoot, 'a/b/c/deep.txt'))).toBe(true);
  });

  it('is upsert-only — a second mount never removes an omitted file', async () => {
    await session.mountFiles([{ path: 'keep.txt', content: 'first' }]);
    await session.mountFiles([{ path: 'other.txt', content: 'second' }]);
    expect(existsSync(path.join(session.projectRoot, 'keep.txt'))).toBe(true);
  });

  it('rejects a missing file as not-found', async () => {
    await expect(session.readFile('nope.txt')).rejects.toMatchObject({ category: 'not-found' });
  });

  it('refuses to write outside the project root', async () => {
    await expect(
      session.mountFiles([{ path: '../escaped.txt', content: 'nope' }]),
    ).rejects.toMatchObject({ category: 'permission-denied' });
    expect(existsSync(path.join(rootDir, 'escaped.txt'))).toBe(false);
  });

  it('refuses to read outside the project root', async () => {
    await expect(session.readFile('../../../etc/passwd')).rejects.toBeInstanceOf(
      SandboxOperationError,
    );
  });

  it('lists files relative to the root, excluding dependency and VCS noise', async () => {
    await session.mountFiles([
      { path: 'package.json', content: '{}' },
      { path: 'src/App.jsx', content: 'x' },
    ]);
    await mkdir(path.join(session.projectRoot, 'node_modules/react'), { recursive: true });
    await writeFile(path.join(session.projectRoot, 'node_modules/react/index.js'), 'x');

    expect([...(await session.listFiles())].sort()).toEqual(['package.json', 'src/App.jsx']);
  });

  it('lists a subdirectory with paths still relative to the root', async () => {
    await session.mountFiles([
      { path: 'src/App.jsx', content: 'x' },
      { path: 'top.txt', content: 'x' },
    ]);
    expect(await session.listFiles('src')).toEqual(['src/App.jsx']);
  });
});

describe('commands', () => {
  it('resolves with a non-zero exit code rather than rejecting', async () => {
    const result = await session.runCommand('node', ['-e', 'process.exit(3)']);
    expect(result.exitCode).toBe(3);
  });

  it('captures stdout and stderr, and streams them while running', async () => {
    const chunks: string[] = [];
    const result = await session.runCommand(
      'node',
      ['-e', 'console.log("out"); console.error("err")'],
      { onOutput: (chunk) => chunks.push(`${chunk.stream}:${chunk.text.trim()}`) },
    );

    expect(result.stdout).toContain('out');
    expect(result.stderr).toContain('err');
    expect(chunks.join('|')).toContain('stdout:out');
    expect(chunks.join('|')).toContain('stderr:err');
  });

  it('runs in the project root', async () => {
    const result = await session.runCommand('node', ['-e', 'process.stdout.write(process.cwd())']);
    // macOS reports /var and /private/var for the same directory.
    expect(result.stdout).toContain(path.basename(session.projectRoot));
  });

  it('does not pass the server environment through to sandboxed code', async () => {
    process.env.JENZI_TEST_FAKE_SECRET = 'sk-should-not-leak';
    try {
      const result = await session.runCommand('node', [
        '-e',
        'process.stdout.write(String(process.env.JENZI_TEST_FAKE_SECRET))',
      ]);
      expect(result.stdout).toBe('undefined');
    } finally {
      delete process.env.JENZI_TEST_FAKE_SECRET;
    }
  });

  it('exports the allocated preview port as PORT', async () => {
    const result = await session.runCommand('node', ['-e', 'process.stdout.write(process.env.PORT)']);
    expect(result.stdout).toBe(String(session.previewPort));
  });

  it('rejects a missing program as unavailable, not unknown', async () => {
    await expect(
      session.runCommand('jenzi-definitely-not-a-real-binary', []),
    ).rejects.toMatchObject({ category: 'unavailable' });
  });
});

describe('processes and preview', () => {
  const SERVER = `
    const http = require('node:http');
    http.createServer((_req, res) => { res.writeHead(200); res.end('ok'); })
      .listen(Number(process.env.PORT), '127.0.0.1');
  `;

  it('rejects getPreview with timeout when nothing is listening', async () => {
    await expect(session.getPreview()).rejects.toMatchObject({ category: 'timeout' });
  });

  it('starts a server, previews it at the allocated port, and frees the port on kill', async () => {
    await session.mountFiles([{ path: 'server.cjs', content: SERVER }]);
    const handle = await session.startProcess('node', ['server.cjs']);

    const preview = await waitForPreview(session);
    expect(preview.url).toBe(`http://127.0.0.1:${session.previewPort}`);
    expect(await (await fetch(preview.url)).text()).toBe('ok');

    await handle.kill();
    // `kill` resolves only once the process has actually stopped, so nothing should answer now.
    await expect(session.getPreview()).rejects.toMatchObject({ category: 'timeout' });
  }, 20_000);

  it('streams a running process output to subscribers, and stops on unsubscribe', async () => {
    await session.mountFiles([
      { path: 'chatty.cjs', content: 'setInterval(() => console.log("tick"), 50);' },
    ]);
    const handle = await session.startProcess('node', ['chatty.cjs']);

    const seen: string[] = [];
    const unsubscribe = handle.onOutput((chunk) => seen.push(chunk.text));
    expect(await waitFor(() => seen.length > 0, 5_000)).toBe(true);

    unsubscribe();
    const countAtUnsubscribe = seen.length;
    await delay(300);
    expect(seen.length).toBe(countAtUnsubscribe);

    await handle.kill();
  }, 20_000);

  it('teardown stops running processes and leaves the project files alone', async () => {
    await session.mountFiles([
      { path: 'server.cjs', content: SERVER },
      { path: 'precious.txt', content: 'the user built this' },
    ]);
    await session.startProcess('node', ['server.cjs']);
    const preview = await waitForPreview(session);

    await session.teardown();

    await expect(fetch(preview.url, { signal: AbortSignal.timeout(2_000) })).rejects.toBeTruthy();
    expect(await readFile(path.join(session.projectRoot, 'precious.txt'), 'utf8')).toBe(
      'the user built this',
    );
  }, 20_000);
});

describe('file change events', () => {
  it('reports changes the sandbox made on its own, and not the caller mountFiles writes', async () => {
    const events: FileChangeEvent[] = [];
    session.onFileChange((event) => events.push(event));

    // Mounted through the port — must be suppressed.
    await session.mountFiles([{ path: 'mounted.txt', content: 'from the host' }]);
    // Written behind the port's back, as a dev server or `npm install` would.
    await writeFile(path.join(session.projectRoot, 'sandbox-wrote-this.txt'), 'from inside');

    // Once the external write has surfaced, the watcher has demonstrably flushed past the mount,
    // which is what makes the negative assertion below meaningful rather than a race.
    const sawExternal = await waitFor(
      () => events.some((event) => event.path === 'sandbox-wrote-this.txt'),
      8_000,
    );
    expect(sawExternal).toBe(true);
    expect(events.some((event) => event.path === 'mounted.txt')).toBe(false);
  }, 20_000);

  it('stops delivering after unsubscribe', async () => {
    const events: FileChangeEvent[] = [];
    const unsubscribe = session.onFileChange((event) => events.push(event));
    unsubscribe();

    await writeFile(path.join(session.projectRoot, 'ignored.txt'), 'x');
    await delay(1_000);
    expect(events).toEqual([]);
  }, 20_000);
});

describe('the provider', () => {
  it('gives each boot its own project root and its own port', async () => {
    const provider = createLocalSandboxProvider({ rootDir });
    const [first, second] = [await provider.boot(), await provider.boot()];
    try {
      expect(first.projectRoot).not.toBe(second.projectRoot);
      expect(first.previewPort).not.toBe(second.previewPort);
    } finally {
      await Promise.all([first.teardown(), second.teardown()]);
    }
  });

  it('reuses one project root across boots when a projectName is given', async () => {
    const provider = createLocalSandboxProvider({ rootDir, projectName: 'recipes' });
    const first = await provider.boot();
    await first.mountFiles([{ path: 'kept.txt', content: 'survives' }]);
    await first.teardown();

    const second = await provider.boot();
    try {
      expect(second.projectRoot).toBe(first.projectRoot);
      expect(new TextDecoder().decode(await second.readFile('kept.txt'))).toBe('survives');
    } finally {
      await second.teardown();
    }
  });

  it('refuses a projectName that escapes the root directory', () => {
    const provider = createLocalSandboxProvider({ rootDir, projectName: '../elsewhere' });
    return expect(provider.boot()).rejects.toMatchObject({ category: 'permission-denied' });
  });
});
