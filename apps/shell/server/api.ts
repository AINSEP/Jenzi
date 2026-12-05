import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { ToolInputError } from '@jini-ai/core';
import type { AgentEvent } from '@jini-ai/chat/core';
import { createSseStream } from '@jini-ai/core/contracts/server';
import { sendWebResponse } from '@jini-ai/http-kit/node-bridge';
import { appIdPattern, engineNames, type AgentReply, type EngineId, type EngineSelection } from '../src/shared/contracts.ts';
import { createAgentRuntime } from './agent.ts';
import { createChatAttachments } from './chat-attachments.ts';
import { reporter, routeHost } from './daemon-http.ts';
import { BadRequest, createProjectTools, object, string, type AgentToolScope } from './project-tools.ts';
import { createWorkspaceTerminal } from './terminal.ts';

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 512_000) throw new BadRequest('Request is too large.');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new BadRequest('Invalid JSON.'); }
}

function engineSelection(value: unknown): EngineSelection {
  const { agentId, model, reasoning } = object(value);
  if (typeof agentId !== 'string' || !Object.hasOwn(engineNames, agentId)) throw new BadRequest('Unknown agent engine.');
  return { agentId: agentId as EngineId, model: model === undefined ? undefined : string(model, 130),
    reasoning: reasoning === undefined ? undefined : string(reasoning, 40) };
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  response.end(JSON.stringify(value));
}

/** Host browser actions and the PTY routes on the same loopback origin. */
export function createApi({ dataDir, repoRoot, origin }: { dataDir: string; repoRoot: string; origin: string }) {
  const previewListeners = new Map<() => void, string>();
  const projects = createProjectTools(dataDir, origin, (id) => {
    for (const [notify, appId] of previewListeners) if (appId === id) notify();
  });
  const agents = createAgentRuntime(dataDir, repoRoot, projects);
  const attachments = createChatAttachments(dataDir, origin);
  const terminals = createWorkspaceTerminal({ origin, projectRoot: projects.root });
  const shutdown = new AbortController();
  const pending = new Set<Promise<void>>();
  const { scheduler } = routeHost(() => Number(new URL(origin).port));
  const activeRuns = new Set<string>();

  function streamPreviewChanges(request: IncomingMessage, response: ServerResponse) {
    if (shutdown.signal.aborted) return json(response, 503, { error: 'Jenzi is shutting down.' });
    const id = new URL(request.url ?? '/', origin).searchParams.get('app');
    if (!id || !appIdPattern.test(id)) return json(response, 400, { error: 'Invalid app ID.' });
    if (previewListeners.size >= 24) return json(response, 503, { error: 'Too many open preview views.' });
    const controller = new AbortController();
    response.once('close', () => controller.abort());
    const signal = AbortSignal.any([controller.signal, shutdown.signal]);
    const stream = createSseStream<{ kind: string; opaqueCursor: string }>({ scheduler }, {
      signal, maxQueuedEvents: 8, formatEvent: () => 'data: changed\n\n',
      onClose: () => previewListeners.delete(notify),
    });
    const notify = () => stream.send({ event: { kind: 'changed', opaqueCursor: '' } });
    previewListeners.set(notify, id);
    const task = sendWebResponse({ response: stream.response, res: response });
    pending.add(task);
    void task.catch(() => controller.abort()).finally(() => pending.delete(task));
    // Initial connection and reconnects both reconcile the view with the latest saved revision.
    notify();
  }

  async function reply(input: Record<string, unknown>, requestSignal: AbortSignal, onEvent: (event: AgentEvent) => void): Promise<AgentReply> {
    const selection = engineSelection(input.selection);
    const prompt = string(input.prompt, 60_000).trim();
    if (!prompt) throw new BadRequest('Enter a message.');
    const id = input.id === undefined ? undefined : string(input.id, 36);
    const threadId = input.threadId === undefined ? undefined : string(input.threadId, 36);
    if (threadId !== undefined && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(threadId)) throw new BadRequest('Invalid chat thread.');
    const message = input.message === undefined ? undefined : string(input.message, 60_000);
    const replyLength = input.replyLength === 'short' || input.replyLength === 'detailed' ? input.replyLength : undefined;
    const conversationId = threadId && `${id ?? 'jenzi'}/${threadId}`;
    const runKey = conversationId ?? randomUUID();
    if (activeRuns.has(runKey)) throw new BadRequest('Wait for the current turn in this thread to finish.');
    if (activeRuns.size >= 4) throw new BadRequest('Four chat runs are active. Wait for one to finish.');
    activeRuns.add(runKey);
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(180_000)]);
    const scope: AgentToolScope = { replyLength };
    const attachmentRunId = randomUUID();
    try {
      if (id) scope.workspace = { id, snapshot: await projects.readSource(id) };
      const upload = await attachments.claim(input.attachmentRefs, attachmentRunId, signal);
      const text = await agents.run({ selection, prompt: prompt + (upload?.notice ?? ''),
        message: message === undefined ? undefined : message + (upload?.notice ?? ''),
        attachments: upload?.fields, conversationId, scope, signal, onEvent });
      return { text, workspace: scope.workspace?.updated };
    } catch (error) {
      const message = signal.reason?.name === 'TimeoutError' ? 'The engine did not finish within three minutes.'
        : error instanceof Error ? error.message : 'The engine failed.';
      if (!requestSignal.aborted) reporter.record({ error, step: 'Run engine', operation: 'jenzi.chat' });
      return { text: '', error: message, workspace: scope.workspace?.updated };
    } finally {
      activeRuns.delete(runKey);
      if (input.attachmentRefs !== undefined) await attachments.cleanup(attachmentRunId).catch((error: unknown) => {
        reporter.record({ error, step: 'Release chat attachments', operation: 'jenzi.chat' });
      });
    }
  }

  async function streamReply(input: Record<string, unknown>, response: ServerResponse, signal: AbortSignal) {
    let cursor = 0;
    const stream = createSseStream<{ kind: string; opaqueCursor: string; data: unknown }>({ scheduler }, { signal, formatEvent: ({ event }) =>
      `id: ${event.opaqueCursor}\nevent: ${event.kind}\ndata: ${JSON.stringify(event.data)}\n\n` });
    function send(kind: string, data: unknown) {
      stream.send({ event: { kind, data, opaqueCursor: String(++cursor) } });
    }
    const output = sendWebResponse({ response: stream.response, res: response });
    try {
      const result = await reply(input, signal, (event) => send('agent', event));
      if (result.workspace) send('workspace', result.workspace);
      if (result.error) send('error', { message: result.error });
      else send('end', {});
    } catch (error) {
      send('error', { message: error instanceof Error ? error.message : 'The engine failed.' });
    } finally {
      stream.end();
      await output;
    }
  }

  function handle(request: IncomingMessage, response: ServerResponse, next: () => void) {
    const isTool = request.url === '/api/tools/call';
    const isPreview = request.url?.startsWith('/api/preview/changes?');
    const isTerminal = /^\/api\/terminals(?:[/?]|$)/.test(request.url ?? '');
    const isAttachment = /^\/api\/attachments(?:\?|$)/.test(request.url ?? '');
    if (!isTool && !isPreview && !isTerminal && !isAttachment) return next();
    const fromShell = request.headers.origin === origin ||
      ((isPreview || isTerminal) && request.method === 'GET' && request.headers['sec-fetch-site'] === 'same-origin');
    if (request.headers.host !== new URL(origin).host || !fromShell) {
      json(response, 403, { error: 'This action requires the local Jenzi shell.' });
      return;
    }
    if (isPreview) {
      if (request.method !== 'GET') return json(response, 405, { error: 'Expected GET.' });
      return streamPreviewChanges(request, response);
    }
    if (isTerminal) {
      void terminals.handle({ incoming: request, out: response }, { origin });
      return;
    }
    if (isAttachment) {
      const task = attachments.handle(request, response).catch((error: unknown) => {
        reporter.record({ error, step: 'Handle chat attachment', operation: 'jenzi.chat' });
        if (response.destroyed) return;
        if (!response.headersSent) json(response, 500, { error: 'Jenzi could not stage the attachment.' });
        else response.destroy();
      });
      pending.add(task);
      void task.finally(() => pending.delete(task));
      return;
    }
    if (request.method !== 'POST' || request.headers['content-type'] !== 'application/json') {
      json(response, 400, { error: 'Expected a JSON POST request.' });
      return;
    }
    const controller = new AbortController();
    response.once('close', () => controller.abort());
    const signal = AbortSignal.any([controller.signal, shutdown.signal]);
    const task = (async () => {
      try {
        const { tool, input: value } = object(await readJson(request));
        const input = object(value);
        if (tool === 'agent.reply' && request.headers.accept === 'text/event-stream') {
          await streamReply(input, response, signal);
          return;
        }
        const result = tool === 'agent.inventory' ? await agents.inventory(input.rescan === true, signal)
          : tool === 'agent.reply' ? await reply(input, signal, () => {}) : await projects.dispatch(tool, input, signal);
        if (!response.destroyed) json(response, 200, result);
      } catch (error) {
        if (response.destroyed) return;
        if (response.headersSent) { response.destroy(); return; }
        const status = error instanceof BadRequest || error instanceof ToolInputError ? 400 : 422;
        if (status === 422) reporter.record({ error, step: 'Execute action', operation: 'jenzi.tools' });
        json(response, status, { error: error instanceof Error ? error.message : 'The action failed.' });
      }
    })();
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }

  return { handle, readApp: projects.readApp, async close() {
    shutdown.abort();
    await Promise.allSettled([terminals.close(), agents.dispose(), projects.close(), ...pending]);
    await attachments.close();
  } };
}
