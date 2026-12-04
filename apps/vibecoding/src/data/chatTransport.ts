import { FETCH_TIMEOUT_MS } from '@jini-ai/platform/fetch-with-timeout';
import { buildTranscript, type AgentEvent, type ChatMessage, type ChatRunStatus } from '@jini-ai/chat/core';
import type { ChatTransport, RunHandlers, StartRunInput } from '@jini-ai/chat/core';
import { daemonFetch, daemonStream } from './daemonFetch';

/**
 * @file Vibecoding's real `ChatTransport` — Stage 3 of `12-server-reuse-plan.md` §6.
 *
 * Replaces the canned-script mock that stood here through Stage 2. That mock existed because Vibecoding
 * had no backend; it now has one (`apps/server`, `createLocalNodeDaemon`), so typing in the
 * composer spawns an actual agent CLI and the transcript renders that CLI's real events. Nothing
 * here is staged.
 *
 * Adapted from Jini's own reference host (`Jini/examples/reference-web/src/daemon-transport.ts`)
 * rather than from Tovu's `apps/admin/src/lib/assistant-transport.ts`: Tovu's is 800 lines carrying
 * a BYOK path, an AG-UI canary path, attachment claims and agent-plugin refs, none of which Jenzi
 * has. The reference is the same four calls against the same routes with none of that. Two
 * deliberate divergences from it are marked below ({@link toChatRunStatus} and the JSON
 * `contextRef`).
 *
 * The four routes, all mounted by the preset's `runs` feature and verified live before this was
 * written:
 * - `POST /api/runs` — start. Body is `{contextRef, agentId}`; there is no `prompt` field, so the
 *   prompt rides inside `contextRef` (see {@link encodeRunContext}).
 * - `GET /api/runs/:runId/events` — SSE. Each frame's `data` is a whole `@jini-ai/protocol`
 *   `RunProtocolEvent`, not a chat `AgentEvent`; reducing one to the other is a transport's job by
 *   `@jini-ai/chat/core`'s own contract, which is what {@link toAgentEvent} does.
 * - `GET /api/runs/:runId` — status.
 * - `POST /api/runs/:runId/cancel` — stop.
 *
 * All four are same-origin through Vite's `/api` proxy. The proxy does not rewrite `Origin`, so the
 * daemon has to allow-list Vibecoding's dev origin explicitly — see `apps/server/src/main.ts`'s
 * `JINI_ALLOWED_ORIGINS` block for why that is a server-side concern and not something this file
 * can paper over with headers.
 *
 * Every call below goes through `./daemonFetch.ts` rather than calling `fetch` directly, so that
 * when the daemon starts requiring a bearer token there is exactly one function to change instead
 * of four call sites here and three more in `../components/BaseChat.hooks.ts`.
 */

/** Fields `ChatPane`'s `runContext` prop supplies per turn — the composer's live model and
 *  reasoning-effort picks. Read by name rather than spread, so a future `runContext` key can never
 *  silently shadow `prompt` in the encoded envelope. */
interface JenziRunContext {
  model?: unknown;
  reasoning?: unknown;
}

interface RunStatusWire {
  id: string;
  /** `@jini-ai/protocol`'s `RunState`, which is NOT `ChatRunStatus` — see {@link toChatRunStatus}. */
  state: string;
}

interface RunResponseWire {
  run: RunStatusWire;
}

interface RunProtocolEventWire {
  kind: 'start' | 'agent' | 'stdout' | 'stderr' | 'error' | 'end';
  payload: unknown;
}

/**
 * How many trailing messages of a conversation go to the agent.
 *
 * A cap rather than none, for the reason Tovu's own transport records: every turn cold-boots a
 * fresh CLI subprocess and pays for the whole input, so an uncapped transcript makes each message
 * in a long chat cost more than the last. 40 is roughly 20 exchanges. `buildTranscript` separately
 * truncates any single oversized message, so this bounds turn COUNT, not turn size.
 */
const MAX_TRANSCRIPT_TURNS = 40;

/**
 * Builds the prompt for one run: the recent conversation, not just the newest message.
 *
 * `buildTranscript` rather than a hand-rolled join — it escapes `## user`/`## assistant` inside
 * message bodies so a pasted heading cannot forge a turn boundary, truncates oversized messages,
 * and summarizes persisted artifacts instead of replaying them. Each run is a cold subprocess with
 * no memory of the last, so the transcript IS the memory.
 * @param history - The pane's full message list.
 * @param agentId - Scopes the transcript to turns from the same agent family.
 * @returns A role-delimited transcript string, empty if `history` holds nothing renderable.
 * @complexity O(n) in total history character count.
 * @overallScore 100/100
 */
function composeRunPrompt(history: readonly ChatMessage[], agentId: string): string {
  return buildTranscript(history.slice(-MAX_TRANSCRIPT_TURNS) as ChatMessage[], { targetAgentId: agentId });
}

/**
 * Encodes everything the run needs besides `agentId` into the one opaque field `POST /api/runs`
 * accepts.
 *
 * Plain JSON, diverging from the reference host's base64 `playground:<...>` encoding: both ends of
 * this envelope are Jenzi's (`apps/server/src/main.ts`'s `resolveRunInput` is the decoder), the
 * value is a JSON request body rather than a URL segment so it needs no transport-safe alphabet,
 * and base64 would make every run's prompt unreadable in devtools and server logs for no gain.
 * Matches what Tovu's own admin transport sends.
 * @param prompt - The transcript from {@link composeRunPrompt}.
 * @param context - The composer's live picks; non-string or empty values are dropped.
 * @returns The `contextRef` string.
 * @complexity O(n) in prompt length.
 * @overallScore 100/100
 */
function encodeRunContext(prompt: string, context: JenziRunContext): string {
  const model = typeof context.model === 'string' && context.model.length > 0 ? context.model : undefined;
  const reasoning =
    typeof context.reasoning === 'string' && context.reasoning.length > 0 ? context.reasoning : undefined;
  return JSON.stringify({
    prompt,
    ...(model === undefined ? {} : { model }),
    ...(reasoning === undefined ? {} : { reasoning }),
  });
}

/**
 * Maps `@jini-ai/protocol`'s `RunState` onto `@jini-ai/chat/core`'s `ChatRunStatus`.
 *
 * The two unions are deliberately different types at different layers and they do not line up:
 * protocol has `starting` and spells cancellation `cancelled`; chat-core has neither, and spells it
 * `canceled`. The reference host casts `run.state` straight through, which silently produces an
 * invalid status for exactly those two states. Mapped here instead. (Tovu maps too, but its table
 * keys `pending`, which is not a member of `RUN_STATES` at all — so neither prior implementation is
 * a safe copy.)
 * @param state - The wire `state` string.
 * @returns The chat-layer status, or `null` for anything unrecognized — this port's existing
 *  "unknown/not trackable" value, not a new state.
 * @complexity O(1).
 * @overallScore 100/100
 */
function toChatRunStatus(state: string): ChatRunStatus | null {
  switch (state) {
    case 'queued':
    case 'starting':
      return 'queued';
    case 'running':
      return 'running';
    case 'succeeded':
      return 'succeeded';
    case 'failed':
      return 'failed';
    case 'cancelled':
      return 'canceled';
    default:
      return null;
  }
}

/** Turns a non-2xx response into the most specific `Error` its body allows, falling back to the
 *  status line. The `.catch`-free `try` is deliberate: a body that fails to parse must not turn
 *  "the server rejected this" into "the client crashed reading the rejection". */
async function readApiError(response: Response): Promise<Error> {
  const fallback = `${response.status} ${response.statusText}`.trim();
  try {
    const body = (await response.json()) as { error?: { message?: string } | string; message?: string };
    const detail = typeof body.error === 'string' ? body.error : body.error?.message;
    return new Error(detail ?? body.message ?? fallback);
  } catch {
    return new Error(fallback);
  }
}

/**
 * Reduces one wire `RunProtocolEvent` to the renderable `AgentEvent` the pane stores, or `null`
 * when it should render nothing.
 *
 * `stdout` is dropped on purpose. `AgentExecutor` publishes raw child stdout for diagnostics AND
 * the parsed, user-visible form as `agent` events; rendering both would leak Claude stream-json and
 * Codex JSONL frames into the transcript alongside their own decoded text. The raw bytes stay in
 * the daemon's durable event log either way.
 * @param event - One decoded SSE frame.
 * @param handlers - Needed for `onToolInputDelta`, which is live-only and never stored.
 * @returns The event to append and render, or `null`.
 * @complexity O(1).
 * @overallScore 100/100
 */
function toAgentEvent(event: RunProtocolEventWire, handlers: RunHandlers): AgentEvent | null {
  if (event.kind === 'stdout') return null;
  if (event.kind === 'stderr') {
    const payload = event.payload as { chunk?: unknown };
    return { kind: 'raw', line: typeof payload.chunk === 'string' ? payload.chunk : '' };
  }
  if (event.kind !== 'agent') return null;

  const payload = event.payload as Record<string, unknown>;
  if (payload.type === 'status' && typeof payload.label === 'string') {
    return {
      kind: 'status',
      label: payload.label,
      ...(typeof payload.detail === 'string' ? { detail: payload.detail } : {}),
    };
  }
  if (payload.type === 'text_delta' && typeof payload.delta === 'string') {
    // One event per delta, not accumulated here: `ChatMessage.events` is what concatenates them
    // into one growing message, so accumulating on both sides would double the text.
    return { kind: 'text', text: payload.delta };
  }
  if (payload.type === 'thinking_delta' && typeof payload.delta === 'string') {
    return { kind: 'thinking', text: payload.delta };
  }
  if (
    payload.type === 'tool_input_delta' &&
    typeof payload.id === 'string' &&
    typeof payload.name === 'string' &&
    typeof payload.delta === 'string'
  ) {
    handlers.onToolInputDelta?.(payload.id, payload.name, payload.delta);
    return null;
  }
  if (payload.type === 'tool_use' && typeof payload.id === 'string' && typeof payload.name === 'string') {
    return { kind: 'tool_use', id: payload.id, name: payload.name, input: payload.input };
  }
  if (payload.type === 'tool_result' && typeof payload.toolUseId === 'string' && typeof payload.content === 'string') {
    return {
      kind: 'tool_result',
      toolUseId: payload.toolUseId,
      content: payload.content,
      isError: payload.isError === true,
    };
  }
  if (payload.type === 'usage') {
    const usage = payload.usage as { input_tokens?: unknown; output_tokens?: unknown } | undefined;
    return {
      kind: 'usage',
      ...(typeof usage?.input_tokens === 'number' ? { inputTokens: usage.input_tokens } : {}),
      ...(typeof usage?.output_tokens === 'number' ? { outputTokens: usage.output_tokens } : {}),
      ...(typeof payload.costUsd === 'number' ? { costUsd: payload.costUsd } : {}),
      ...(typeof payload.durationMs === 'number' ? { durationMs: payload.durationMs } : {}),
    };
  }
  // Every unrecognized `type` reaches the pane through the `ext` escape hatch rather than being
  // dropped, so a future renderer can opt in without a transport change.
  //
  // SECURITY, and the reason this is spelled out at the fallback rather than left implicit: the
  // `data` here is model-controlled, and `ext` events are dispatched by `name` through
  // `@jini-ai/chat/react`'s `ext-event-renderer-registry`. Vibecoding registers NO renderer today, and
  // an unregistered name renders nothing at all (that registry has no fallback card, unlike the
  // tool one) — so nothing below executes. But two of the renderers a host CAN register there,
  // `McpUiSurfaceCard` and `A2uiSurfaceCard`, host content in an iframe. Registering either one in
  // Vibecoding would put model-controlled markup inside Vibecoding's own origin — which is precisely the
  // origin `apps/server/src/main.ts` allow-lists for full, unauthenticated access to the daemon.
  // If a surface renderer is ever wanted here, it belongs on a separate origin, not this one.
  return { kind: 'ext', name: typeof payload.type === 'string' ? payload.type : 'agent', data: payload };
}

/** Extracts one SSE frame's `data:` lines. A frame with no data line (a comment/keepalive) yields
 *  `null` rather than a parse error. */
function parseSseFrame(frame: string): RunProtocolEventWire | null {
  const data = frame
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trimStart())
    .join('\n');
  if (data.length === 0) return null;
  return JSON.parse(data) as RunProtocolEventWire;
}

/**
 * Reads `GET /api/runs/:runId/events` to completion, pushing each translated event at `handlers`.
 *
 * Opened through `daemonStream` rather than `daemonFetch` — see that function's doc for why this
 * one request must not carry a timeout, and why it is `fetch` rather than `EventSource`.
 * @param runId - The server-minted run id.
 * @param handlers - Where events, errors, and completion are reported.
 * @param signal - Caller's detach signal (unmount or explicit cancel).
 * @throws If the stream cannot be opened, or closes before an `end` frame while not aborted — a
 *  truncated stream is a real failure and reporting it beats leaving the pane streaming forever.
 * @complexity O(n) in total bytes streamed; buffers at most one incomplete frame.
 * @overallScore 100/100
 */
async function streamRun(runId: string, handlers: RunHandlers, signal?: AbortSignal): Promise<void> {
  const response = await daemonStream(`/api/runs/${encodeURIComponent(runId)}/events`, signal);
  if (!response.ok) throw await readApiError(response);
  if (!response.body) throw new Error('The daemon returned an empty event stream');

  const events: AgentEvent[] = [];
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  let reachedEnd = false;

  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffered += decoder.decode(value, { stream: !done }).replaceAll('\r\n', '\n');
      let boundary = buffered.indexOf('\n\n');
      while (boundary >= 0) {
        const frame = buffered.slice(0, boundary);
        buffered = buffered.slice(boundary + 2);
        boundary = buffered.indexOf('\n\n');
        const wireEvent = parseSseFrame(frame);
        if (!wireEvent) continue;
        if (wireEvent.kind === 'error') {
          const payload = wireEvent.payload as { message?: unknown };
          handlers.onError(new Error(typeof payload.message === 'string' ? payload.message : 'The run failed'));
          continue;
        }
        if (wireEvent.kind === 'end') {
          const payload = wireEvent.payload as { status?: unknown };
          if (payload.status === 'failed') handlers.onError(new Error('The agent run failed'));
          reachedEnd = true;
          handlers.onDone(events);
          continue;
        }
        const event = toAgentEvent(wireEvent, handlers);
        if (event) {
          events.push(event);
          handlers.onEvent(event);
        }
      }
      if (done) break;
    }
    if (!reachedEnd && !signal?.aborted) throw new Error('The daemon event stream closed before the run ended');
  } finally {
    reader.releaseLock();
  }
}

/**
 * Builds the `ChatTransport` `<ChatPane>` uses to run agents on Jenzi's daemon.
 *
 * Stateless and dependency-free — every method addresses the daemon by route, so there is nothing
 * to configure and nothing to keep in sync between calls. `startRun` returns as soon as the run
 * exists server-side; the stream is read in the background and reported through `handlers`, which
 * is what lets the composer re-enable while the agent is still working.
 * @returns A transport bound to the same-origin `/api/runs` surface.
 * @complexity O(1) to construct.
 * @overallScore 100/100
 */
export function createDaemonChatTransport(): ChatTransport {
  return {
    async startRun(input: StartRunInput, handlers: RunHandlers) {
      const agentId = input.agentId;
      // No default agent id: sending one the operator did not pick would spawn the wrong CLI, and
      // the picker always supplies one, so absence is a real bug worth naming.
      if (agentId === undefined) throw new Error('Pick an agent runtime before sending a message');
      const prompt = composeRunPrompt(input.history, agentId);
      if (!prompt) throw new Error('There is nothing to send yet');

      const response = await daemonFetch(
        '/api/runs',
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            contextRef: encodeRunContext(prompt, (input.context ?? {}) as JenziRunContext),
            agentId,
          }),
          signal: input.signal,
        },
        { timeoutMs: FETCH_TIMEOUT_MS.QUICK },
      );
      if (!response.ok) throw await readApiError(response);

      const { run } = (await response.json()) as RunResponseWire;
      void streamRun(run.id, handlers, input.signal).catch((error: unknown) => {
        // An abort is the caller detaching on purpose, not a failure to report.
        if (!input.signal.aborted) handlers.onError(error instanceof Error ? error : new Error(String(error)));
      });
      return { runId: run.id };
    },

    async reattachRun(runId, handlers, options) {
      await streamRun(runId, handlers, options?.signal);
    },

    async fetchRunStatus(runId) {
      const response = await daemonFetch(
        `/api/runs/${encodeURIComponent(runId)}`,
        {},
        { timeoutMs: FETCH_TIMEOUT_MS.QUICK },
      );
      if (response.status === 404) return null;
      if (!response.ok) throw await readApiError(response);
      return toChatRunStatus(((await response.json()) as RunResponseWire).run.state);
    },

    async stopRun(runId) {
      const response = await daemonFetch(
        `/api/runs/${encodeURIComponent(runId)}/cancel`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ reason: 'Canceled from Jenzi Vibecoding' }),
        },
        { timeoutMs: FETCH_TIMEOUT_MS.QUICK },
      );
      if (!response.ok) throw await readApiError(response);
    },
  };
}
