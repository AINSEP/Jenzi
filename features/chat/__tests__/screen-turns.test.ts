import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { expect, test, vi } from 'vitest';
import { hookView } from '../../../development/testing/hook-view';
import { bindScopedTransport, type ReplyIO } from '../src/client/durable-run';
import { useConfirmationOffer } from '../src/react/approval-hooks';
import { RetryTurnSlot, useRetryTurn, type RetryTurn } from '../src/react/retry-turn';

const thread = 'saved';
const user = { role: 'user', id: 'question', content: 'Describe the sketch' };
const failed = { role: 'assistant', id: 'answer', content: 'Partial', runStatus: 'failed' };
const turn = { history: [user], conversationId: thread, assistantMessageId: failed.id, userMessageId: user.id,
  signal: new AbortController().signal, agentId: 'artist', context: { model: 'small' }, attachments: [{ path: 'sketch.png' }] };

function dock(request: ReplyIO['request'], persistUserTurn = vi.fn(async () => {})) {
  const reply = { request, pause: async () => {}, repair: { endpoint: '/fixture', fetch: vi.fn() }, newId: () => 'local', repairRequest: () => ({}) };
  return bindScopedTransport({
    ports: { reply, shellWindowId: () => 'window', readPageContext: () => null, completeWindowTurn() {} } as never,
    config: { chats: { persistUserTurn }, configLoaded: true, executionMode: 'byok' } as never,
    activeThread: { current: thread }, clearAppChatQueue() {}, recordPendingSave() {},
  });
}

function end(status: string, error?: string) {
  return new Response('id: 1\nevent: end\ndata: ' + JSON.stringify({ status, error }) + '\n\n');
}

test('send saves first, uses the selected model and file, and explains a failed reply', async () => {
  const saved = Promise.withResolvers<void>();
  const save = vi.fn(() => saved.promise);
  const request = vi.fn<ReplyIO['request']>(async action => action === 'start'
    ? Response.json({ runId: 'run' }) : end('failed', 'Provider offline'));
  const onTerminal = vi.fn();
  const receipt = dock(request, save).startRun(turn as never, { onTerminal, onEvent: vi.fn() } as never);
  expect(save).toHaveBeenCalledWith({ conversationId: thread, message: user });
  expect(request).not.toHaveBeenCalled();
  saved.resolve();
  await receipt;
  expect(request.mock.calls[0]).toMatchObject(['start', { threadId: thread, message: user.content,
    requestedMode: 'byok', selection: { agentId: 'artist', model: 'small' }, attachmentRefs: ['sketch.png'] }, turn.signal]);
  await vi.waitFor(() => expect(onTerminal).toHaveBeenCalledWith(expect.objectContaining({
    status: 'failed', events: [expect.objectContaining({ label: 'Provider offline', detail: expect.stringMatching(/try again/i) })],
  })));
});

test('stop on a reopened chat cancels its saved run and a late completion cannot replace it', async () => {
  const stream = Promise.withResolvers<Response>();
  const request = vi.fn<ReplyIO['request']>(async action => action === 'follow' ? stream.promise : Response.json({ status: 'canceled' }));
  const client = dock(request);
  const onTerminal = vi.fn();
  const following = client.reattachRun('run', { onTerminal, onEvent: vi.fn() } as never);
  await client.stopRun('run');
  expect(request.mock.calls[1].slice(0, 2)).toMatchObject(['stop', { threadId: thread, runId: 'run' }]);
  stream.resolve(end('succeeded'));
  await following;
  expect(onTerminal.mock.calls).toMatchObject([[{ status: 'canceled' }]]);
});

test('a reopened failed turn retries once after saving, keeping a newer draft', async () => {
  const saved = Promise.withResolvers<void>();
  const retryPrompt = vi.fn();
  const setDraft = vi.fn();
  let offer: RetryTurn | null = null;
  const publish = (value: RetryTurn | null) => { offer = value; };
  const pane = { conversation: { conversationId: thread, messages: [user, failed] }, queuedMessages: [],
    composer: { draft: 'next idea', attachments: [], setDraft }, selection: { model: 'small' }, retryPrompt };
  hookView(() => useRetryTurn(pane as never, { thread, waitForSave: () => saved.promise }),
    Probe => createElement(RetryTurnSlot.Provider, { value: publish }, createElement(Probe)), createRoot, flushSync);
  const first = offer!.run();
  await offer!.run();
  expect(retryPrompt).not.toHaveBeenCalled();
  saved.resolve();
  await first;
  expect(retryPrompt.mock.calls).toEqual([[user.content, failed.id]]);
  expect(setDraft).toHaveBeenCalledWith('next idea');
});

function review() {
  const invoke = vi.fn(async () => ({}));
  const ports = { invoke, shellWindowId: () => 'window' };
  const view = hookView(() => useConfirmationOffer(ports as never, undefined, false), createElement, createRoot, flushSync);
  flushSync(() => view.read().onConfirmation({ type: 'confirmation', token: 'ticket', replyId: failed.id,
    html: '<p>Review</p>', card: { title: 'Change drawing' } } as never));
  const choice = () => view.read().pending[0]?.choice;
  const answer = (value: string) => choice()!.onAnswer!({ cardId: choice()!.card.id, answer: { kind: 'choice', value } } as never);
  return { invoke, choice, answer };
}

test.each(['approve', 'deny'])('approval card closes after the server accepts %s', async decision => {
  const card = review();
  expect(await card.answer(decision)).toBe(true);
  expect(card.invoke.mock.calls).toMatchObject([['workspace.confirmation_answer',
    { token: 'ticket', windowId: 'window', decision }, expect.any(AbortSignal)]]);
  await vi.waitFor(() => expect(card.choice()).toBeUndefined());
});

test('late answer leaves a retry choice without sending the decision a second time', async () => {
  const card = review();
  const deadline = new AbortController();
  const pending = Promise.withResolvers<object>();
  card.invoke.mockReturnValueOnce(pending.promise);
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(deadline.signal);
  const answering = card.answer('approve');
  timeout.mockRestore();
  deadline.abort();
  expect(await answering).toBe(false);
  pending.resolve({});
  await vi.waitFor(() => expect(card.choice()?.card).toMatchObject({ summary: expect.stringContaining('Answer not confirmed') }));
  expect(card.invoke).toHaveBeenCalledOnce();
});
