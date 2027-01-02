import { expect, test, vi } from 'vitest';
import { bindScopedTransport, type ReplyIO } from '../src/client/durable-run';

function client(request: ReplyIO['request']) {
  const reply = { request, pause: async () => {} };
  return bindScopedTransport({
    ports: { reply, shellWindowId: () => 'window', readPageContext: () => null, completeWindowTurn() {} } as never,
    config: { chats: { persistUserTurn: async () => {} }, configLoaded: true, executionMode: 'byok' } as never,
    activeThread: { current: 'thread' }, clearAppChatQueue() {}, recordPendingSave() {},
  });
}

test('lost start receipt recovers by reply ID and reconnects after the last unique frame', async () => {
  const calls: string[] = [];
  const frame = 'id: 1\nevent: agent\ndata: {"kind":"text","text":"one"}\n\n';
  const transport = client(async (action, input) => {
    calls.push(action);
    if (action === 'start') throw new Error('offline');
    if (action === 'status') {
      expect(input).toMatchObject({ replyId: 'reply', threadId: 'thread' });
      return Response.json({ runId: 'run', status: 'running' });
    }
    if (calls.length === 3) return new Response(frame);
    expect(input).toMatchObject({ after: 1 });
    return new Response(frame + 'id: 2\nevent: end\ndata: {"status":"succeeded"}\n\n');
  });
  const done = Promise.withResolvers<void>();
  const onEvent = vi.fn();
  const receipt = await transport.startRun({ conversationId: 'thread', assistantMessageId: 'reply', signal: new AbortController().signal,
    history: [{ role: 'user', content: 'hello' }] } as never,
  { onEvent, onTerminal: () => done.resolve(), onError: done.reject } as never);
  await done.promise;
  expect(receipt).toEqual({ runId: 'run' });
  expect(calls).toEqual(['start', 'status', 'follow', 'follow']);
  expect(onEvent.mock.calls.map(([event]) => event).filter(event => event.kind === 'text'))
    .toEqual([{ kind: 'text', text: 'one' }]);
});

test('unconfirmed completion stops reconnecting without claiming a saved terminal', async () => {
  const request = vi.fn(async () => new Response('event: unconfirmed\ndata: {}\n\n'));
  const onTerminal = vi.fn();
  const onEvent = vi.fn();
  await expect(client(request).follow({ runId: 'run', threadId: 'thread', after: 0,
    handlers: { onEvent, onTerminal } as never })).rejects.toThrow('could not be confirmed');
  expect(onEvent.mock.calls.map(([event]) => event)).toEqual([{ kind: 'status', label: 'Reconnecting…' }]);
  expect(request).toHaveBeenCalledTimes(3);
  expect(onTerminal).not.toHaveBeenCalled();
});

test('a reopened Dashboard keeps review delivery through an unconfirmed save without replaying live effects', async () => {
  const request = vi.fn<ReplyIO['request']>()
    .mockResolvedValueOnce(new Response('event: unconfirmed\ndata: {}\n\n'))
    .mockResolvedValueOnce(new Response('id: 5\nevent: end\ndata: {"status":"succeeded","events":[{"kind":"text","text":"saved reply"}]}\n\n'));
  const onTerminal = vi.fn();
  await client(request).follow({ runId: 'run', threadId: 'thread', after: 4,
    handlers: { onEvent: vi.fn(), onTerminal } as never });
  expect(request).toHaveBeenCalledTimes(2);
  for (const [action, input] of request.mock.calls) {
    expect(action).toBe('follow');
    expect(input).toMatchObject({ after: 4, reviewWindowId: 'window', windowId: undefined, live: false });
  }
  expect(onTerminal).toHaveBeenCalledOnce();
  expect(onTerminal).toHaveBeenCalledWith(expect.objectContaining({ runId: 'run', status: 'succeeded',
    events: [{ kind: 'text', text: 'saved reply' }] }));
});

test('a Preview repair starts the same saved run as any other message', async () => {
  const previewRepair = { viewId: 'view', offer: 'offer' };
  const calls: string[] = [];
  let sent: object | undefined;
  const transport = client(async (action, input) => {
    calls.push(action);
    if (action === 'start') {
      sent = input;
      expect(input).toMatchObject({ previewRepair, replyId: 'reply', threadId: 'thread' });
      return Response.json({ runId: 'run', status: 'queued' });
    }
    return new Response('id: 1\nevent: end\ndata: {"status":"succeeded"}\n\n');
  });
  const done = Promise.withResolvers<void>();
  const receipt = await transport.startRun({ conversationId: 'thread', assistantMessageId: 'reply', signal: new AbortController().signal,
    context: { previewRepair, retryReplyId: 'previous' }, folders: ['old'], attachments: [{ path: 'draft.txt' }],
    history: [{ role: 'user', content: 'Fix it' }] } as never,
  { onEvent() {}, onTerminal: () => done.resolve(), onError: done.reject } as never);
  await done.promise;
  expect(receipt).toEqual({ runId: 'run' });
  expect(sent).toMatchObject({ message: 'Fix it', retryReplyId: undefined, folders: undefined, attachmentRefs: undefined });
  expect(calls).toEqual(['start', 'follow']);
});
