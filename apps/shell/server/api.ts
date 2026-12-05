import type { IncomingMessage, ServerResponse } from 'node:http';
import { createSseStream } from '@jini-ai/core/contracts/server';
import { sendWebResponse } from '@jini-ai/http-kit/node-bridge';
import { engineNames, type AgentReply, type EngineId, type EngineSelection } from '../src/shared/contracts.ts';
import { createAgentRuntime } from './agent.ts';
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
export function createApi({ dataDir, origin }: { dataDir: string; origin: string }) {
  const projects = createProjectTools(dataDir, origin);
  const agents = createAgentRuntime(dataDir, projects);
  const terminals = createWorkspaceTerminal({ origin, projectRoot: projects.root });
  const shutdown = new AbortController();
  const pending = new Set<Promise<void>>();
  const { scheduler } = routeHost(() => Number(new URL(origin).port));
  let activeRuns = 0;

  async function reply(input: Record<string, unknown>, requestSignal: AbortSignal, onText: (delta: string) => void): Promise<AgentReply> {
    const selection = engineSelection(input.selection);
    const prompt = string(input.prompt, 60_000).trim();
    if (!prompt) throw new BadRequest('Enter a message.');
    const id = input.id === undefined ? undefined : string(input.id, 36);
    if (activeRuns >= 4) throw new BadRequest('Four chat runs are active. Wait for one to finish.');
    activeRuns++;
    const signal = AbortSignal.any([requestSignal, AbortSignal.timeout(180_000)]);
    const scope: AgentToolScope = { busy: false };
    try {
      if (id) scope.workspace = { id, snapshot: await projects.read(id, { signal }) };
      const text = await agents.run({ selection, prompt, scope, signal, onText });
      return { text, workspace: scope.workspace?.updated };
    } catch (error) {
      const message = signal.reason?.name === 'TimeoutError' ? 'The engine did not finish within three minutes.'
        : error instanceof Error ? error.message : 'The engine failed.';
      if (!requestSignal.aborted) reporter.record({ error, step: 'Run engine', operation: 'jenzi.chat' });
      return { text: '', error: message, workspace: scope.workspace?.updated };
    } finally {
      activeRuns--;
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
      const result = await reply(input, signal, (delta) => send('text', { delta }));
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
    const isTerminal = /^\/api\/terminals(?:[/?]|$)/.test(request.url ?? '');
    if (!isTool && !isTerminal) return next();
    const fromShell = request.headers.origin === origin ||
      (isTerminal && request.method === 'GET' && request.headers['sec-fetch-site'] === 'same-origin');
    if (request.headers.host !== new URL(origin).host || !fromShell) {
      json(response, 403, { error: 'This action requires the local Jenzi shell.' });
      return;
    }
    if (isTerminal) {
      void terminals.handle({ incoming: request, out: response }, { origin });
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
        const status = error instanceof BadRequest ? 400 : 422;
        if (status === 422) reporter.record({ error, step: 'Execute action', operation: 'jenzi.tools' });
        json(response, status, { error: error instanceof Error ? error.message : 'The action failed.' });
      }
    })();
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }

  return { handle, async close() {
    shutdown.abort();
    await Promise.allSettled([terminals.close(), agents.dispose(), projects.close(), ...pending]);
  } };
}
