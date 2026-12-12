import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bindAppDirectory } from '../server/composition/slices/apps.ts';
import { appFacesFiles } from '../server/starter.ts';
import { initialBoardForm, reduceBoardForm, validateBoardTitle, type BoardFormEvent } from '../../../examples/linked-task-list/core/board-form.ts';
import type { AppIntent } from '../../../examples/linked-task-list/core/ports.ts';
import { formatBoardRoute, parseBoardRoute, type RouteConfig } from '../../../examples/linked-task-list/core/routes.ts';
import { createIntentSession } from '../../../examples/linked-task-list/mobile/src/intents.ts';
import { createWebNavigator } from '../../../examples/linked-task-list/web/src/adapters.ts';
import { findForbiddenCoreImports } from '../test-support/savant-fixture/boundary.ts';
import { createFixtureClient } from '../test-support/savant-fixture/client.ts';
import { createFixtureHost } from '../test-support/savant-fixture/host.ts';
import { createIdentityRegistry, scopeKey, type FixturePrincipal } from '../test-support/savant-fixture/identity.ts';
import { createMemoryBoardRepository, createSqliteBoardRepository, type BoardRepository } from '../test-support/savant-fixture/repository.ts';
import { inspectSqlite } from '../test-support/savant-fixture/sqlite-inspect.ts';

async function readTree(root: string): Promise<Record<string, string>> {
  const entries = await readdir(root, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async entry => {
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      const children = await readTree(path);
      return Object.entries(children).map(([name, content]) => [entry.name + '/' + name, content] as const);
    }
    return [[entry.name, await readFile(path, 'utf8')] as const];
  }));
  return Object.fromEntries(nested.flat());
}

describe('the ordinary Linked starter generation', () => {
  it('creates the Both app through apps.create with the shared slice and no host adapters', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'savant-linked-'));
    try {
      const apps = bindAppDirectory(dir, message => { throw new Error(message); });
      const app = await apps.create('Slice', 'linked');
      expect(app.platform).toBe('linked');
      const files = await readTree(await apps.root(app.id));
      for (const path of ['core/ports.ts', 'core/routes.ts', 'core/board-form.ts', 'core/app/dependencies.ts',
        'web/src/adapters.ts', 'web/src/App.tsx', 'mobile/src/adapters.ts', 'mobile/src/intents.ts', 'mobile/src/App.tsx']) {
        expect(Object.hasOwn(files, path), path).toBe(true);
      }
      // Test-only host composition and repositories stay outside the generated app.
      expect(Object.keys(files).filter(path => /(?:fixture|host|test-support)/.test(path))).toEqual([]);
      expect(Object.keys(files).filter(path => /^(?:apps|packages)\//.test(path))).toEqual([]);
      expect(findForbiddenCoreImports(files)).toEqual([]);
      // The web-only dependency graph installs no Expo package.
      const webPackage = JSON.parse(appFacesFiles['package.json']!);
      expect(Object.keys(webPackage.dependencies).filter(name => /^(?:expo|@expo\/|react-native)/.test(name))).toEqual([]);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

const mobile: RouteConfig = { scheme: 'jenzi', authority: 'fieldnotes', basePath: '/' };
const web: RouteConfig = { scheme: 'https', authority: 'preview.example', basePath: '/app/index.html' };

describe('the pure Board route parser', () => {
  it('accepts the Board and Board item intents, including a same-document web hash', () => {
    expect(parseBoardRoute({ href: 'jenzi://fieldnotes/board', config: mobile }))
      .toEqual({ ok: true, route: { screen: 'board' }, returnTo: null });
    expect(parseBoardRoute({ href: 'jenzi://fieldnotes/board/item/item-1', config: mobile }))
      .toEqual({ ok: true, route: { screen: 'boardItem', itemId: 'item-1' }, returnTo: null });
    expect(parseBoardRoute({ href: 'https://preview.example/app/index.html#/board/item/abc?returnTo=%2Fboard', config: web }))
      .toEqual({ ok: true, route: { screen: 'boardItem', itemId: 'abc' }, returnTo: { screen: 'board' } });
    expect(parseBoardRoute({ href: '#' + formatBoardRoute({ screen: 'boardItem', itemId: 'abc' }), config: mobile }).ok).toBe(true);
  });

  it('normalizes Expo Go only for the explicitly bound development origin', () => {
    const expoGo = { ...mobile, expoGoOrigin: 'exp://127.0.0.1:8081' };
    expect(parseBoardRoute({ href: 'exp://127.0.0.1:8081/--/board/item/abc', config: expoGo }))
      .toEqual({ ok: true, route: { screen: 'boardItem', itemId: 'abc' }, returnTo: null });
    expect(parseBoardRoute({ href: 'exp://127.0.0.1:8081/--/board/item/abc', config: mobile }))
      .toEqual({ ok: false, error: 'bad-scheme' });
    expect(parseBoardRoute({ href: 'exp://192.168.1.9:8081/--/board/item/abc', config: expoGo }))
      .toEqual({ ok: false, error: 'bad-scheme' });
  });

  const rejected: readonly { href: string; config: RouteConfig; error: string }[] = [
    { href: 'jenzi://fieldnotes/board/item/' + 'a'.repeat(2100), config: mobile, error: 'too-long' },
    { href: 'jenzi://fieldnotes/board?&', config: mobile, error: 'bad-parameter' },
    { href: 'jenzi://fieldnotes/board?returnTo=/board&', config: mobile, error: 'bad-parameter' },
    { href: 'jenzi://fieldnotes/board?returnTo=/board&returnTo=/board', config: mobile, error: 'duplicate-parameter' },
    { href: 'jenzi://fieldnotes/board?returnTo=/board&%72eturnTo=/board', config: mobile, error: 'duplicate-parameter' },
    { href: 'jenzi://fieldnotes/board?x=1', config: mobile, error: 'unknown-parameter' },
    { href: 'jenzi://fieldnotes/board?returnTo=https%3A%2F%2Fevil.example%2F', config: mobile, error: 'out-of-scope' },
    { href: '//evil.example/board', config: mobile, error: 'protocol-relative' },
    { href: 'jenzi://fieldnotes/board\\item', config: mobile, error: 'backslash' },
    { href: 'jenzi://fieldnotes/board\u0000item', config: mobile, error: 'control-character' },
    { href: 'jenzi://fieldnotes/board/../secret', config: mobile, error: 'traversal' },
    { href: 'jenzi://fieldnotes/board//item', config: mobile, error: 'empty-segment' },
    { href: 'jenzi://fieldnotes/board/item/a%2Fb', config: mobile, error: 'encoded-separator' },
    { href: 'jenzi://fieldnotes/board/item/%ZZ', config: mobile, error: 'bad-encoding' },
    { href: 'https://user@preview.example/app/index.html#/board', config: web, error: 'credentials' },
    { href: 'other://fieldnotes/board', config: mobile, error: 'bad-scheme' },
    { href: 'https://preview.example/elsewhere/page.html#/board', config: web, error: 'out-of-scope' },
    { href: 'jenzi://fieldnotes/nope', config: mobile, error: 'unknown-route' },
  ];
  it.each(rejected)('rejects $href as $error', ({ href, config, error }) => {
    expect(parseBoardRoute({ href, config })).toEqual({ ok: false, error });
  });

  it('never throws on malformed references', () => {
    for (const href of ['', '%', '#', '?', 'jenzi://', '://x', 'https://preview.example/app/index.html#', '\u0000', '#%2']) {
      expect(() => parseBoardRoute({ href, config: mobile })).not.toThrow();
    }
  });
});

describe('the shared Board form machine', () => {
  it('uses one title rule for the form and the host', () => {
    expect(validateBoardTitle({ title: '  ' })).toEqual({ ok: false, errors: { title: expect.stringContaining('1–100') } });
    expect(validateBoardTitle({ title: ' Task ' })).toEqual({ ok: true, title: 'Task' });
    expect(validateBoardTitle({ title: 'x'.repeat(101) }).ok).toBe(false);
  });

  it('sends one request on a double submit, retries only a transient failure with the same key, and keeps input', () => {
    let state = initialBoardForm;
    function step(event: BoardFormEvent) {
      const next = reduceBoardForm({ state, event });
      state = next.state;
      return next.effect;
    }
    expect(step({ type: 'change', title: 'New item' })).toBeNull();
    expect(step({ type: 'submit', key: 'key-1' })).toEqual({ type: 'send', key: 'key-1', title: 'New item' });
    expect(step({ type: 'submit', key: 'key-2' })).toBeNull();
    expect(step({ type: 'transient' })).toBeNull();
    expect(state.values.title).toBe('New item');
    expect(step({ type: 'retry' })).toEqual({ type: 'retry', key: 'key-1', title: 'New item' });
    expect(step({ type: 'result', result: { status: 'committed', itemId: 'item-1', revision: 1 } })).toBeNull();
    expect(state.status).toBe('committed');
  });

  it('never retries a validation error or a conflict', () => {
    const invalid = reduceBoardForm({ state: initialBoardForm, event: { type: 'submit', key: 'key-1' } });
    expect(invalid.effect).toBeNull();
    expect(invalid.state.errors.title).toBeDefined();
    const sent = reduceBoardForm({ state: { ...initialBoardForm, values: { title: 'ok' } }, event: { type: 'submit', key: 'key-2' } }).state;
    const conflict = reduceBoardForm({ state: sent, event: { type: 'result', result: { status: 'conflict', message: 'same key' } } });
    expect(conflict.effect).toBeNull();
    expect(conflict.state.key).toBeNull();
    expect(reduceBoardForm({ state: conflict.state, event: { type: 'retry' } }).effect).toBeNull();
  });
});

function createFakeWindow(href = 'https://preview.example/app/index.html?design=console') {
  const url = new URL(href);
  const events = new Map<string, Set<() => void>>();
  const emit = (type: string) => { for (const listener of events.get(type) ?? []) listener(); };
  let backCalls = 0;
  const location = {
    get protocol() { return url.protocol; },
    get host() { return url.host; },
    get pathname() { return url.pathname; },
    get search() { return url.search; },
    get hash() { return url.hash; },
    set hash(value: string) { url.hash = value; emit('hashchange'); },
  };
  const history = {
    // Like the browser: replacing the URL fires no hash or pop event.
    replaceState(_data: unknown, _unused: string, next?: string | URL | null) {
      if (typeof next === 'string' && next.startsWith('#')) url.hash = next;
    },
    back() { backCalls += 1; },
  };
  const window = {
    location, history,
    addEventListener(type: string, listener: () => void) {
      const set = events.get(type) ?? new Set();
      set.add(listener);
      events.set(type, set);
    },
  };
  return {
    window: window as unknown as Window,
    url,
    backCalls: () => backCalls,
    // The browser itself, not the adapter: ordinary Back loses the hash and fires popstate.
    browserBack() { url.hash = ''; emit('popstate'); },
    // The existing Skip to tasks anchor changes only the fragment.
    followAnchor(hash: string) { url.hash = hash; emit('hashchange'); },
  };
}

describe('the web face lifecycle', () => {
  it('keeps the visible Back to board in-document from a directly entered item hash', () => {
    const fake = createFakeWindow('https://preview.example/app/index.html?design=console#/board/item/direct');
    const navigator = createWebNavigator({ window: fake.window });
    expect(navigator.current()).toEqual({ screen: 'boardItem', itemId: 'direct' });
    navigator.back(); // The method the visible Back to board button calls.
    expect(fake.url.pathname).toBe('/app/index.html');
    expect(fake.url.search).toBe('?design=console');
    expect(fake.url.hash).toBe('#/board');
    expect(fake.backCalls()).toBe(0);
    expect(navigator.current()).toEqual({ screen: 'board' });
  });

  it('still treats ordinary browser Back to a hashless Board as the Board', () => {
    const fake = createFakeWindow();
    const navigator = createWebNavigator({ window: fake.window });
    navigator.navigate({ screen: 'boardItem', itemId: 'item-1' });
    fake.browserBack();
    expect(navigator.current()).toEqual({ screen: 'board' });
  });

  it('keeps the route snapshot through the existing Skip to tasks anchor', () => {
    const fake = createFakeWindow();
    const navigator = createWebNavigator({ window: fake.window });
    navigator.navigate({ screen: 'boardItem', itemId: 'item-1' });
    const seen: AppIntent[] = [];
    navigator.subscribe(intent => seen.push(intent));
    fake.followAnchor('#tasks-heading');
    expect(navigator.current()).toEqual({ screen: 'boardItem', itemId: 'item-1' });
    expect(seen).toEqual([]);
  });

  it('publishes an in-document replacement without a hash or pop event', () => {
    const fake = createFakeWindow();
    const navigator = createWebNavigator({ window: fake.window });
    const seen: AppIntent[] = [];
    navigator.subscribe(intent => seen.push(intent));
    navigator.replace({ screen: 'boardItem', itemId: 'item-2' });
    expect(fake.url.hash).toBe('#/board/item/item-2');
    expect(seen.at(-1)).toEqual({ screen: 'boardItem', itemId: 'item-2' });
    expect(navigator.current()).toEqual({ screen: 'boardItem', itemId: 'item-2' });
  });

  it('returns a stable snapshot between changes', () => {
    const fake = createFakeWindow();
    const navigator = createWebNavigator({ window: fake.window });
    expect(navigator.current()).toBe(navigator.current());
  });
});

describe('the phone intent lifecycle', () => {
  const config: RouteConfig = { scheme: 'jenzi', authority: 'fieldnotes', basePath: '/', expoGoOrigin: 'exp://127.0.0.1:8081' };

  it('reads and delivers the Expo Go cold link once', async () => {
    let reads = 0;
    const session = createIntentSession({
      config,
      readInitialUrl: async () => { reads += 1; return 'exp://127.0.0.1:8081/--/board/item/cold'; },
    });
    const seen: AppIntent[] = [];
    session.subscribe(intent => seen.push(intent));
    await session.initial();
    await session.initial();
    session.resume();
    expect(reads).toBe(1);
    expect(seen[0]).toEqual({ screen: 'boardItem', itemId: 'cold' });
  });

  it('treats an absent initial URL as no route', async () => {
    const session = createIntentSession({ config, readInitialUrl: async () => null });
    const seen: AppIntent[] = [];
    session.subscribe(intent => seen.push(intent));
    await session.initial();
    expect(seen).toEqual([]);
  });

  it('keeps a valid cold route eligible after a rejected warm link', async () => {
    let resolveInitial!: (href: string | null) => void;
    const session = createIntentSession({ config, readInitialUrl: () => new Promise(resolve => { resolveInitial = resolve; }) });
    const seen: AppIntent[] = [];
    session.subscribe(intent => seen.push(intent));
    const initial = session.initial();
    session.warm('exp://not-bound.example/--/board/item/warm');
    resolveInitial('jenzi://fieldnotes/board/item/cold');
    await initial;
    expect(seen).toEqual([{ screen: 'boardItem', itemId: 'cold' }]);
  });

  it('lets a newer local route supersede a pending cold read', async () => {
    let resolveInitial!: (href: string | null) => void;
    const session = createIntentSession({ config, readInitialUrl: () => new Promise(resolve => { resolveInitial = resolve; }) });
    const seen: AppIntent[] = [];
    session.subscribe(intent => seen.push(intent));
    const initial = session.initial();
    session.navigate({ screen: 'boardItem', itemId: 'local' });
    resolveInitial('jenzi://fieldnotes/board/item/cold');
    await initial;
    expect(seen).toEqual([{ screen: 'boardItem', itemId: 'local' }]);
  });

  it('fails closed for Expo Go when no development origin is bound', async () => {
    const session = createIntentSession({
      config: { ...config, expoGoOrigin: undefined },
      readInitialUrl: async () => 'exp://127.0.0.1:8081/--/board/item/cold',
    });
    const seen: AppIntent[] = [];
    session.subscribe(intent => seen.push(intent));
    await session.initial();
    expect(seen).toEqual([]);
  });

  it('lets a warm route win over a delayed initial read and never replays it on resume', async () => {
    let resolveInitial!: (href: string | null) => void;
    const session = createIntentSession({
      config,
      readInitialUrl: () => new Promise<string | null>(resolve => { resolveInitial = resolve; }),
    });
    const seen: AppIntent[] = [];
    session.subscribe(intent => seen.push(intent));
    const initial = session.initial();
    session.warm('jenzi://fieldnotes/board/item/warm');
    resolveInitial('jenzi://fieldnotes/board/item/cold');
    await initial;
    expect(seen).toEqual([{ screen: 'boardItem', itemId: 'warm' }]);
    session.back();
    session.resume();
    await session.initial();
    expect(seen).toEqual([
      { screen: 'boardItem', itemId: 'warm' },
      { screen: 'board' },
      { screen: 'board' },
    ]);
  });
});

const principals: FixturePrincipal[] = [
  { token: 'writer-token', id: 'member-a', app: 'fieldnotes', environment: 'preview', capabilities: ['board:read', 'board:write'] },
  { token: 'reader-token', id: 'member-b', app: 'fieldnotes', environment: 'preview', capabilities: ['board:read'] },
  { token: 'foreign-token', id: 'member-c', app: 'other-app', environment: 'preview', capabilities: ['board:read', 'board:write'] },
];
const writerScope = scopeKey({ app: 'fieldnotes', environment: 'preview', principal: 'member-a' });

type OpenedRepository = { repository: BoardRepository; close(): Promise<void> };
const adapters: { name: string; open(): Promise<OpenedRepository> }[] = [
  { name: 'memory', async open() {
    const repository = createMemoryBoardRepository();
    return { repository, close: () => repository.close() };
  } },
  { name: 'SQLite', async open() {
    const dir = await mkdtemp(join(tmpdir(), 'savant-sqlite-'));
    const repository = createSqliteBoardRepository({ path: join(dir, 'board.sqlite') });
    return { repository, async close() { await repository.close(); await rm(dir, { recursive: true, force: true }); } };
  } },
];

describe.each(adapters)('the scoped Board host over $name', ({ open }) => {
  it('admits allowed writes, revalidates, denies, hides foreign scope, and keeps one receipt per key', async () => {
    const { repository, close } = await open();
    try {
      let loseNextResponse = false;
      const host = createFixtureHost({
        identities: createIdentityRegistry(principals), repository,
        afterCommit: () => { if (loseNextResponse) { loseNextResponse = false; throw new Error('response lost'); } },
      });

      const first = await host.submit({ token: 'writer-token', key: 'key-1', title: ' First item ' });
      expect(first.status).toBe('committed');
      const firstId = first.status === 'committed' ? first.itemId : '';
      expect(await host.read({ token: 'writer-token' })).toEqual({
        status: 'ok', board: { scope: writerScope, revision: 1, items: [{ id: firstId, title: 'First item' }] },
      });

      // Bypassing the form does not bypass the title rule.
      expect(await host.submit({ token: 'writer-token', key: 'key-bad', title: 'x'.repeat(101) }))
        .toEqual({ status: 'invalid', fields: { title: expect.stringContaining('1–100') } });
      // A known scope without the write grant is a typed refusal.
      expect(await host.submit({ token: 'reader-token', key: 'key-denied', title: 'Denied' }))
        .toEqual({ status: 'denied', reason: 'forbidden' });
      // A foreign scope is opaque, and a scope in the body is never consulted.
      const foreign = { app: 'other-app', environment: 'preview', principal: 'member-c' };
      expect(await host.read({ token: 'writer-token', target: foreign })).toEqual({ status: 'denied', reason: 'not-found' });
      expect(await host.submit({ token: 'writer-token', key: 'key-foreign', title: 'Foreign', target: foreign }))
        .toEqual({ status: 'denied', reason: 'not-found' });
      expect((await host.submit({ token: 'writer-token', key: 'key-body', title: 'Body scope', body: foreign })).status).toBe('committed');
      // The same request key in another scope is a separate submission, not a replay.
      expect(await host.submit({ token: 'foreign-token', key: 'key-1', title: 'Other item' }))
        .toMatchObject({ status: 'committed', revision: 1 });
      // The request key is bounded before it reaches the deduplication key.
      expect(await host.submit({ token: 'writer-token', key: 'k'.repeat(129), title: 'Too long key' }))
        .toEqual({ status: 'invalid', fields: {}, formError: expect.stringContaining('128') });

      // A lost response replays the same key: one item, the original result.
      loseNextResponse = true;
      await expect(host.submit({ token: 'writer-token', key: 'key-replay', title: 'Replay' })).rejects.toThrow('response lost');
      const replayResult = await host.submit({ token: 'writer-token', key: 'key-replay', title: 'Replay' });
      expect(replayResult.status).toBe('committed');
      const replayId = replayResult.status === 'committed' ? replayResult.itemId : '';
      const board = await host.read({ token: 'writer-token' });
      expect(board.status === 'ok' ? board.board?.items.filter(item => item.title === 'Replay') ?? [] : []).toHaveLength(1);

      // The same key with a different valid payload conflicts.
      expect(await host.submit({ token: 'writer-token', key: 'key-replay', title: 'Changed' }))
        .toEqual({ status: 'conflict', message: expect.stringContaining('different payload') });

      // Clearing one fixture scope removes the board and its receipts.
      await host.clear({ token: 'writer-token' });
      expect(await host.read({ token: 'writer-token' })).toEqual({ status: 'ok', board: null });
      const afterClear = await host.submit({ token: 'writer-token', key: 'key-replay', title: 'Replay' });
      expect(afterClear).toMatchObject({ status: 'committed', revision: 1 });
      expect(afterClear.status === 'committed' ? afterClear.itemId : '').not.toBe(replayId);
    } finally { await close(); }
  });

  it('keeps both items when two different keys commit concurrently', async () => {
    const { repository, close } = await open();
    try {
      const host = createFixtureHost({ identities: createIdentityRegistry(principals), repository });
      const [a, b] = await Promise.all([
        host.submit({ token: 'writer-token', key: 'race-a', title: 'Race A' }),
        host.submit({ token: 'writer-token', key: 'race-b', title: 'Race B' }),
      ]);
      expect([a.status, b.status]).toEqual(['committed', 'committed']);
      const read = await host.read({ token: 'writer-token' });
      expect(read.status === 'ok' ? read.board?.items.map(item => item.title).sort() ?? [] : [])
        .toEqual(['Race A', 'Race B']);
      expect(read.status === 'ok' ? read.board?.revision : undefined).toBe(2);
    } finally { await close(); }
  });
  it('keeps one item when the same key commits concurrently', async () => {
    const { repository, close } = await open();
    try {
      const host = createFixtureHost({ identities: createIdentityRegistry(principals), repository });
      const [a, b] = await Promise.all([
        host.submit({ token: 'writer-token', key: 'same-key', title: 'Same' }),
        host.submit({ token: 'writer-token', key: 'same-key', title: 'Same' }),
      ]);
      const ids = [a, b].map(result => result.status === 'committed' ? result.itemId : '');
      expect(ids[0]).toBeTruthy();
      expect(ids[0]).toBe(ids[1]);
      const read = await host.read({ token: 'writer-token' });
      expect(read.status === 'ok' ? read.board?.items ?? [] : []).toHaveLength(1);
    } finally { await close(); }
  });

  it('keeps clear exclusive and fences a declaration retained across it', async () => {
    const { repository, close } = await open();
    try {
      const scope = 'guard-scope';
      const lease = repository.begin(scope);
      await expect(repository.clearScope(scope)).rejects.toThrow(/exclusive/i);
      // A declaration computed under the old epoch, retained past the clear.
      const retained = {
        scope, generation: lease.generation, expectedRevision: 0,
        board: { scope, revision: 1, items: [{ id: 'stale', title: 'Stale' }] },
        key: 'stale-key', fingerprint: 'stale',
        result: { status: 'committed', itemId: 'stale', revision: 1 } as const,
      };
      lease.release();
      // Exclusivity is per fixture scope: another scope's lease does not block this clear.
      const other = repository.begin('other-scope');
      await repository.clearScope(scope);
      other.release();
      expect(await repository.commit(retained)).toEqual({ applied: false, receipt: null, stale: 'scope' });
      expect(await repository.read(scope)).toBeNull();
      const fresh = repository.begin(scope);
      expect(await repository.commit({ ...retained, generation: fresh.generation, key: 'fresh-key' }))
        .toMatchObject({ applied: true });
      fresh.release();
    } finally { await close(); }
  });
});

describe('the fixture client', () => {
  it('replays the same key when the response is lost', async () => {
    let lose = true;
    const repository = createMemoryBoardRepository();
    const host = createFixtureHost({
      identities: createIdentityRegistry(principals), repository,
      afterCommit: () => { if (lose) { lose = false; throw new Error('response lost'); } },
    });
    const client = createFixtureClient({ host });
    client.switchAccount('writer-token');
    expect((await client.submit({ key: 'key-lost', title: 'Replayed' })).status).toBe('committed');
    const read = await host.read({ token: 'writer-token' });
    expect(read.status === 'ok' ? read.board?.items ?? [] : []).toHaveLength(1);
  });

  it('never replays the retry under an account switched in the meantime', async () => {
    let lose = true;
    const repository = createMemoryBoardRepository();
    const host = createFixtureHost({
      identities: createIdentityRegistry(principals), repository,
      afterCommit: () => { if (lose) { lose = false; throw new Error('response lost'); } },
    });
    // Count what reaches the transport, so a denied retry cannot hide as a quiet no-op.
    const transportCalls: unknown[] = [];
    const submit = host.submit;
    const transport = { ...host, submit(input: Parameters<typeof submit>[0]) {
      transportCalls.push(input.token);
      return submit(input);
    } };
    let switched = false;
    const client = createFixtureClient({
      host: transport,
      onRetry: () => { if (!switched) { switched = true; client.switchAccount('reader-token'); } },
    });
    client.switchAccount('writer-token');
    expect(await client.submit({ key: 'key-switch', title: 'Switch' })).toEqual({ status: 'discarded' });
    // Exactly the one dispatch: the retry was skipped at the transport, not sent as the reader.
    expect(transportCalls).toEqual(['writer-token']);
    expect(await host.read({ token: 'reader-token' })).toEqual({ status: 'ok', board: null });
  });

  it('discards a late response after an account switch', async () => {
    const host = createFixtureHost({ identities: createIdentityRegistry(principals), repository: createMemoryBoardRepository() });
    const client = createFixtureClient({ host });
    client.switchAccount('writer-token');
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    const late = client.submit({ key: 'key-late', title: 'Late item', gate });
    client.switchAccount('reader-token');
    release();
    expect(await late).toEqual({ status: 'discarded' });
  });

  it('drives the richer form state only through the idempotent fixture transport', async () => {
    let lose = true;
    const host = createFixtureHost({
      identities: createIdentityRegistry(principals), repository: createMemoryBoardRepository(),
      afterCommit: () => { if (lose) { lose = false; throw new Error('response lost'); } },
    });
    const client = createFixtureClient({ host });
    client.switchAccount('writer-token');
    let form = reduceBoardForm({ state: initialBoardForm, event: { type: 'change', title: 'Form item' } }).state;
    const submitted = reduceBoardForm({ state: form, event: { type: 'submit', key: 'form-key' } });
    if (!submitted.effect) throw new Error('Expected a send effect');
    form = submitted.state;
    const result = await client.submit({ key: submitted.effect.key, title: submitted.effect.title });
    if (result.status === 'discarded') throw new Error('The fixture transport discarded the response');
    form = reduceBoardForm({ state: form, event: { type: 'result', result } }).state;
    expect(form.status).toBe('committed');
    const read = await host.read({ token: 'writer-token' });
    expect(read.status === 'ok' ? read.board?.items ?? [] : []).toHaveLength(1);
  });
});

describe('the SQLite fixture adapter', () => {
  it('keeps records and receipts readable across the additive v1 to v2 migration', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'savant-migration-'));
    try {
      const path = join(dir, 'board.sqlite');
      const v1 = createSqliteBoardRepository({ path, version: 1 });
      const result = { status: 'committed', itemId: 'item-1', revision: 4 } as const;
      expect(await v1.commit({
        scope: 'scope', generation: 0, expectedRevision: 0, board: { scope: 'scope', revision: 4, items: [{ id: 'item-1', title: 'Kept' }] },
        key: 'receipt-key', fingerprint: 'fingerprint', result,
      })).toMatchObject({ applied: true });
      await v1.close();
      const v2 = createSqliteBoardRepository({ path });
      expect(await v2.read('scope')).toEqual({ scope: 'scope', revision: 4, items: [{ id: 'item-1', title: 'Kept' }] });
      expect(await v2.receipt('scope', 'receipt-key')).toEqual({ fingerprint: 'fingerprint', result });
      await v2.close();
      // Reopen the file directly: the schema is v2 and the additive index exists, not just readable fields.
      const reopened = inspectSqlite(path);
      expect(reopened.version).toBe(2);
      expect(reopened.indexes).toContain('receipts_by_fingerprint');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
