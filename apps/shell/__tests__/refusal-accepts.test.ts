import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createDesignTools } from '@jenzi/design/server';
import { createAndroidPhone } from '../server/android-phone.ts';
import { string } from '../server/project-tool-catalog.ts';
import { bindProjectToolPolicy } from '../server/project-tool-policy.ts';

const signal = new AbortController().signal;

it('says what a text field accepts', () => {
  expect(() => string('abcd', 3)).toThrow('Expected text of at most 3 characters.');
  expect(() => string(undefined, 36)).toThrow('Expected text of at most 36 characters.');
});

it('says what each Android phone argument accepts', async () => {
  const phone = createAndroidPhone(() => ({ url: 'exp://192.168.1.2:8081', signal }));
  const call = (input: Record<string, unknown>) => phone('app', { sessionId: 'session', ...input }, signal, 'assistant');
  await expect(call({ action: 'fly' })).rejects.toThrow('"action" must be one of: list, open, logs, screenshot, tap, swipe, type');
  await expect(call({ action: 'tap', x: -1, y: 0 })).rejects.toThrow('"x" must be a whole number from 0 to 16383');
  await expect(call({ action: 'swipe', x: 0, y: 0, toX: 0, toY: 0, durationMs: 9 })).rejects.toThrow('"durationMs" must be a whole number from 50 to 3000');
  await expect(call({ action: 'type', text: '$HOME' })).rejects.toThrow('"text" must be 1 to 200 characters without control characters, $ or backticks');
  await expect(call({ action: 'logs', x: 1 })).rejects.toThrow('"logs" accepts only: sessionId, action, target');
});

it('says what Design arrange positions and sizes accept', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'design-refusal-'));
  await mkdir(join(dir, 'checkout'));
  await mkdir(join(dir, 'data', 'app'), { recursive: true });
  await writeFile(join(dir, 'data', 'app', 'app.json'), '{}');
  const tools = createDesignTools(join(dir, 'data'), {
    checkout: join(dir, 'checkout'), isId: value => /^[a-z0-9-]+$/.test(value), designPath: () => '/design',
    trashRecord: (() => { throw new Error('unused'); }) as never, loadSampleBoard: async () => ({ screens: [], sketch: [] }),
    sampleBoardTitle: 'Sample', reverseChanges: () => ({ conflicts: [], patch: {}, needsDelete: [] }),
  });
  const { id: boardId } = await tools.dispatch('design.board.create', 'app', { title: 'Board' }, signal) as { id: string };
  const arrange = (item: object) => tools.dispatch('design.board.arrange', 'app', { boardId, items: [item] }, signal);
  await expect(arrange({ id: 'a', x: 200_000, y: 0 })).rejects.toThrow('"x" must be a number from -100000 to 100000');
  await expect(arrange({ id: 'a', x: 0, y: 0, scale: 0 })).rejects.toThrow('"scale" must be a number above 0');
  await expect(arrange({ x: 0, y: 0 })).rejects.toThrow('Each item needs an "id" from design.board.open');
});

it('says what an AI agent setting accepts', async () => {
  let authorize!: (input: Record<string, unknown>) => Promise<unknown>;
  const { registrations } = bindProjectToolPolicy({ observability: { source: () => ({ read: async () => [] }) },
    execution: { toolRegistrations: (approve: typeof authorize) => { authorize = approve; return []; } } } as never);
  registrations(() => ({ onConfirm: vi.fn() }) as never, 'owner');
  const set = (key: string, scope: string, value: unknown) => authorize({ ctx: { run: { id: 'run' }, signal },
    namespace: 'core.execution', key, scope, value });
  await expect(set('byok.maxTokens', 'workspace', -1)).rejects.toThrow('a whole number, 0 or more, at scope "workspace"');
  await expect(set('localCli.model', 'workspace', 'x')).rejects.toThrow('a model ID or "", at scope "user"');
  await expect(set('byok.model', 'workspace', 'x'.repeat(131))).rejects.toThrow('text of at most 130 characters, at scope "workspace"');
});
