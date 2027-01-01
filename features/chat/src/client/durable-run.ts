import { type PreviewRepairIntent, type WindowEvent } from '../contract.ts';
import type { RuntimeAccess } from '../react/runtime-inventory';
import type { ChatDockPorts, Landing } from '../react/ports';
import type { ExecutionConfig } from '@jini-ai/core/contracts/execution';
import { type UseAssistantChats } from '@jini-ai/admin/shell/hooks/use-assistant-chats.hooks';
import { decodeSseFrames, decodeSseStream } from '@jini-ai/agent-runtime/providers/sse-decode';
import { type AgentEvent, type ChatRunStatus, type ChatTransport, type RunHandlers, type StartRunInput, type TurnTerminalEvent } from '@jini-ai/chat/core';
import { withFailureNotice } from '../terminal-notice.ts';
import { createFetchSseTransport, mapJsonChatSseFrame } from '@jini-ai/chat/transports/fetch-sse';
import { replyHistory } from './reply-input';

export const legacyRunPrefix = 'preview-repair:';
type FollowCall = { runId: string; threadId: string; handlers: RunHandlers; after: number };
type FollowConnection = { signal?: AbortSignal; windowId?: string };
export type ScopedTransport = ChatTransport & { follow: (input: FollowCall, options?: FollowConnection) => Promise<void> };
type Receipt = { runId: string; status: ChatRunStatus };
type SavedTerminal = { status: TurnTerminalEvent['status']; error?: string; events?: AgentEvent[] };

class ReplyHttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

export type ReplyIO = {
  request(action: 'start' | 'status' | 'follow' | 'stop', input: object, signal?: AbortSignal): Promise<Response>;
  pause(attempt: number, signal: AbortSignal): Promise<void>;
  newId(): string;
  repair: Pick<Parameters<typeof createFetchSseTransport>[0], 'endpoint' | 'fetch'>;
  repairRequest(input: object): RequestInit;
};

async function replyRequest(io: ReplyIO, { action, input }: { action: Parameters<ReplyIO['request']>[0]; input: object }, { signal }: { signal?: AbortSignal }) {
  const response = await io.request(action, input, signal);
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ReplyHttpError(response.status, body?.error ?? `The agent request failed (${response.status}).`);
  }
  return response;
}
type FollowReply = {
  appId: string | undefined; runId: string; threadId: string; handlers: RunHandlers; after: number;
  terminals: Map<string, (end: SavedTerminal) => void>;
  decodeWindow: <Frame extends { event: string | null; data: string }>(frames: AsyncIterable<Frame>) => AsyncIterable<Frame>;
};
type FollowOptions = {
  reviewWindowId?: string;
  signal?: AbortSignal; windowId?: string;
  onResult?: (kind: 'app' | 'workspace', data: string) => void; onSettled?: () => void;
};

async function followReply(io: ReplyIO, input: FollowReply, { signal, windowId, reviewWindowId, onResult, onSettled }: FollowOptions = {}) {
  const { appId, runId, threadId, handlers, terminals, decodeWindow } = input;
  let { after } = input;
  let terminal = false;
  let attempts = 0;
  const stopped = new AbortController();
  const waiting = signal ? AbortSignal.any([signal, stopped.signal]) : stopped.signal;
  const settle = (end: SavedTerminal) => {
    if (terminal || signal?.aborted) return;
    terminal = true;
    stopped.abort();
    handlers.onTerminal?.({ runId, status: end.status, events: withFailureNotice(end),
      ...(end.error ? { error: new Error(end.error) } : {}) });
    if (!appId) onSettled?.();
  };
  function receiveFrame(frame: { id?: string | null; event: string | null; data: string }) {
    const seq = Number(frame.id);
    if (seq > 0) {
      if (seq <= after) return;
      after = seq;
      // A connection alone may replay old frames. Only new progress resets the delay.
      attempts = 0;
    }
    if (frame.event === 'agent') handlers.onEvent(JSON.parse(frame.data) as AgentEvent);
    else if (frame.event === 'end') settle(JSON.parse(frame.data) as SavedTerminal);
    else if (frame.event === 'app' || frame.event === 'workspace') onResult?.(frame.event, frame.data);
  }
  let unconfirmed = 0;
  async function attach() {
    const body = (await replyRequest(io, { action: 'follow', input: { id: appId, threadId, runId, after, windowId, reviewWindowId, live: !!windowId } }, { signal })).body;
    if (!body) throw new Error('The agent response was empty.');
    for await (const frame of decodeWindow(decodeSseFrames({ source: body as typeof body & AsyncIterable<Uint8Array> }))) {
      if (frame.event === 'unconfirmed') {
        unconfirmed++;
        return;
      }
      receiveFrame(frame);
      if (terminal) break;
    }
  }
  terminals.set(runId, settle);
  try {
    while (!signal?.aborted && !terminal) {
      await attach().catch(error => { if (error instanceof ReplyHttpError && error.status < 500) throw error; });
      if (terminal || signal?.aborted) break;
      if (unconfirmed >= 3) throw new Error('The reply finished but its save could not be confirmed. Reopen the chat to check it.');
      if (!attempts) handlers.onEvent({ kind: 'status', label: 'Reconnecting…' });
      await io.pause(attempts++, waiting);
    }
  } finally {
    if (terminals.get(runId) === settle) terminals.delete(runId);
  }
}

type AppLink = Extract<WindowEvent, { type: 'app-link' }>;

export type ScopedTransportSettings = {
  onAppLink: (link: AppLink) => void;
  runtimeAccess: RuntimeAccess; unsupportedReason?: string;
  appId?: string; chats: Pick<UseAssistantChats, 'activeId' | 'ensureConversationId' | 'persistUserTurn'>; replyLength: string;
  onConfirmation: (event: Extract<WindowEvent, { type: 'confirmation' }>, detached?: boolean) => void;
  onTerminalAction: (event: Extract<WindowEvent, { type: 'terminal' }>) => void;
  executionMode: ExecutionConfig['mode']; configLoaded: boolean;
  onResult?: (kind: 'app' | 'workspace', data: string) => void; onSettled?: () => void;
};
type WindowFrame = { event: string | null; data: string };
type DecodeWindow = <Frame extends WindowFrame>(frames: AsyncIterable<Frame>) => AsyncIterable<Frame>;
type ReplyInputFactory = (input: { input: StartRunInput; message: string }) => ReturnType<typeof buildReplyInput>;

function buildReplyInput({ ports, config, input, message }: {
  ports: ChatDockPorts; config: ScopedTransportSettings; input: StartRunInput; message: string;
}) {
  const { appId, executionMode, replyLength } = config;
  if (executionMode === 'local-cli') {
    if (config.unsupportedReason) throw new Error(config.unsupportedReason);
    const { runnable, blocked } = config.runtimeAccess.current();
    if (!runnable.some(row => row.id === input.agentId)) {
      throw new Error(blocked.find(row => row.id === input.agentId)?.reason ?? 'Choose an available engine.');
    }
  }
  const previewRepair = input.context?.previewRepair as PreviewRepairIntent | undefined;
  const { prompt, previousReplyId, historyOmitted: noHistory, omittedMessages } = replyHistory(input, message);
  // A hosted model has only this prompt; a CLI normally resumes its own session, so a partial window is not news there.
  const historyOmitted = noHistory || (omittedMessages > 0 && executionMode !== 'local-cli');
  return {
    id: appId, windowId: ports.shellWindowId(), windowEvents: true, threadId: input.conversationId ?? undefined, prompt, message, replyLength,
    pageContext: ports.readPageContext(), requestedMode: executionMode,
    previewRepair,
    ...(!previewRepair && historyOmitted && { historyOmitted: true }),
    previousReplyId: previewRepair ? undefined : previousReplyId, replyId: input.assistantMessageId,
    retryReplyId: previewRepair ? undefined : input.context?.retryReplyId,
    folders: previewRepair ? undefined : input.folders,
    attachmentRefs: previewRepair ? undefined : input.attachments?.map(({ path }) => path),
    selection: { agentId: input.agentId, model: input.context?.model, reasoning: input.context?.reasoning },
  };
}

function bindWindowDecoder({ ports, config, clearAppChatQueue }: { clearAppChatQueue(id: string): void; ports: ChatDockPorts; config: ScopedTransportSettings }): DecodeWindow {
  const { appId, onConfirmation, onTerminalAction } = config;
  return async function* decodeWindow<Frame extends WindowFrame>(frames: AsyncIterable<Frame>) {
    // A navigation may replace the dock. Let Jini settle this reply before applying it.
    let landing: Landing | undefined;
    const confirmations = new Set<string>();
    let complete = false;
    function receive(event: WindowEvent) {
      if (event.type === 'confirmation') {
        if (event.html) confirmations.add(event.token);
        else confirmations.delete(event.token);
        onConfirmation(event);
      } else if (event.type === 'terminal') onTerminalAction(event);
      else if (event.type === 'app-link') config.onAppLink(event);
      else if (event.type === 'local-access') ports.refreshLocalAccess();
      else if (event.type === 'execution-settings') ports.refreshExecution();
      else if (event.type === 'apps-purged') event.appIds.forEach(clearAppChatQueue);
      else if (event.type === 'navigate' || event.type === 'history') landing = event;
    }
    try {
      for await (const frame of frames) {
        if (frame.event === 'window') {
          receive(JSON.parse(frame.data) as WindowEvent);
          continue;
        }
        if (frame.event === 'end') complete = true;
        yield frame;
      }
    } finally {
      for (const token of confirmations) onConfirmation({ type: 'confirmation', token }, !complete);
      if (complete) ports.completeWindowTurn(appId, landing);
    }
  };
}

function bindLegacyTransport(io: ReplyIO, { config, replyInput, decodeWindow }: {
  config: ScopedTransportSettings; replyInput: ReplyInputFactory; decodeWindow: DecodeWindow;
}) {
  const { appId, onResult, onSettled } = config;
  return createFetchSseTransport({
    ...io.repair, agentId: 'jenzi', ids: () => legacyRunPrefix + io.newId(),
    decode: ({ source }) => decodeWindow(decodeSseStream({ source })),
    maxHistoryMessages: 0, maxHistoryMessageChars: 0,
    requestBuilder({ input, message }) {
      return io.repairRequest(replyInput({ input, message }));
    },
    frameMapper({ frame }) {
      if (frame.event === 'agent') return { event: JSON.parse(frame.data) as AgentEvent };
      if (frame.event === 'app') {
        onResult?.('app', frame.data);
        return {};
      }
      if (frame.event === 'workspace') {
        onResult?.('workspace', frame.data);
        return {};
      }
      return mapJsonChatSseFrame({ frame, directiveEventName: 'directive', streamError: 'The engine failed.' });
    },
    copy: { noUserMessage: 'Enter a message.', missingBody: 'The agent response was empty.',
      requestFailed: ({ status }) => `The agent request failed (${status}).` },
  }, { onLifecycle: ({ phase }) => { if (phase === 'aborted' || !appId && phase === 'settled') onSettled?.(); } });
}

async function recoverRunReceipt(io: ReplyIO, { payload, signal, appId, conversationId }: {
  payload: ReturnType<typeof buildReplyInput>; signal: AbortSignal; appId: string | undefined; conversationId: string;
}): Promise<Receipt | undefined> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(5500)]);
  let attempts = 0;
  do {
    try {
      return await (await replyRequest(io, { action: 'status', input: { id: appId, threadId: conversationId, replyId: payload.replyId } }, { signal: deadline })).json();
    } catch { await io.pause(attempts++, deadline); }
  } while (!deadline.aborted);
  return undefined;
}

async function requestRunReceipt(io: ReplyIO, input: {
  payload: ReturnType<typeof buildReplyInput>; signal: AbortSignal; appId: string | undefined; conversationId: string;
}) {
  const { payload, signal } = input;
  try {
    const response = await replyRequest(io, { action: 'start', input: payload }, { signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]) });
    const receipt: Receipt = await response.json();
    return receipt;
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof ReplyHttpError && error.status < 500) throw error;
    return recoverRunReceipt(io, input);
  }
}

function bindStartRun(io: ReplyIO, { recordPendingSave, config, transport, replyInput, follow }: {
  recordPendingSave: PendingSave; config: ScopedTransportSettings; transport: ChatTransport; replyInput: ReplyInputFactory; follow: ScopedTransport['follow'];
}): ChatTransport['startRun'] {
  const { appId, chats, configLoaded } = config;
  const { ensureConversationId, persistUserTurn } = chats;
  return async (input, handlers) => {
    if (!configLoaded) throw new Error('Wait for AI agent settings to load.');
    const deadline = AbortSignal.timeout(6000);
    const gate = AbortSignal.any([deadline, input.signal, ...(input.cancelSignal ? [input.cancelSignal] : [])]);
    const pending = async () => {
      const thread = input.conversationId ?? await ensureConversationId();
      gate.throwIfAborted();
      const plainText = !input.context?.previewRepair && !input.attachments?.length && !input.folders?.length;
      if (thread && plainText) recordPendingSave(appId, thread, input.userMessageId,
        typeof input.context?.retryReplyId === 'string' ? input.context.retryReplyId : undefined);
      const user = input.history[input.history.map(({ role }) => role).lastIndexOf('user')];
      if (thread && user) {
        const { inputPending: _pending, ...accepted } = user;
        await persistUserTurn({ conversationId: thread, message: accepted });
      }
      gate.throwIfAborted();
      if (thread) recordPendingSave(appId, thread);
      return { thread, user };
    };
    // The request that can start a model lives strictly outside the raced
    // operation. A late chat save must never wake up and launch a second run.
    let stop: () => void;
    const interrupted = new Promise<never>((_, reject) => {
      stop = () => reject(gate.reason === deadline.reason ?
        new Error('Jenzi could not confirm the chat save. No reply was started.') : gate.reason);
      if (gate.aborted) stop();
      else gate.addEventListener('abort', stop, { once: true });
    });
    const { thread, user } = await Promise.race([pending(), interrupted])
      .finally(() => gate.removeEventListener('abort', stop));
    const turn = { ...input, conversationId: thread };
    if (input.context?.previewRepair) return transport.startRun(turn, handlers);
    input.signal.throwIfAborted();
    if (!user?.content || !thread || !input.assistantMessageId) throw new Error('Enter a message in an open chat.');
    const payload = replyInput({ input: turn, message: user.content });
    const receipt = await requestRunReceipt(io, { payload, signal: input.signal, appId, conversationId: thread });
    if (!receipt?.runId) throw new Error('Start not confirmed');
    const { runId } = receipt;
    void follow({ runId, threadId: thread, handlers, after: 0 }, { signal: input.signal, windowId: payload.windowId })
      .catch(error => { if (!input.signal.aborted) handlers.onError(error); });
    return { runId };
  };
}

type PendingSave = (appId: string | undefined, thread: string, messageId?: string, failedReplyId?: string) => void;

export function bindScopedTransport({ recordPendingSave, ports, config, activeThread, clearAppChatQueue }: {
  recordPendingSave: PendingSave; clearAppChatQueue(id: string): void;
  ports: ChatDockPorts; config: ScopedTransportSettings; activeThread: { current: UseAssistantChats['activeId'] };
}): ScopedTransport {
  const { appId, onResult, onSettled } = config;
  const replyInput: ReplyInputFactory = ({ input, message }) => buildReplyInput({ ports, config, input, message });
  const decodeWindow = bindWindowDecoder({ ports, config, clearAppChatQueue });
  const io = ports.reply;
  const transport = bindLegacyTransport(io, { config, replyInput, decodeWindow });
  const terminals = new Map<string, (end: SavedTerminal) => void>();
  function currentThread() {
    if (!activeThread.current) throw new Error('Open the chat thread for this reply.');
    return activeThread.current;
  }
  const follow: ScopedTransport['follow'] = (input, options = {}) =>
    followReply(ports.reply, { ...input, appId, terminals, decodeWindow }, {
      ...options, onResult, onSettled,
      // App chats have an approval subscription. Dashboard reviews live only on the initiating stream.
      reviewWindowId: appId || options.windowId ? undefined : ports.shellWindowId(),
    });
  return { ...transport, follow,
    async reattachRun(runId, handlers, options) {
      if (runId.startsWith(legacyRunPrefix)) return transport.reattachRun(runId, handlers, options);
      return follow({ runId, threadId: currentThread(), handlers, after: 0 }, { signal: options?.signal });
    },
    requiresTerminalConfirmation: runId => !runId.startsWith(legacyRunPrefix),
    async fetchRunStatus(runId) {
      if (runId.startsWith(legacyRunPrefix)) return transport.fetchRunStatus(runId);
      try {
        const receipt: Receipt = await (await replyRequest(io, { action: 'status', input: { id: appId, threadId: currentThread(), runId } }, { signal: AbortSignal.timeout(3000) })).json();
        return receipt.status;
      } catch { return null; }
    },
    async stopRun(runId) {
      if (runId.startsWith(legacyRunPrefix)) return transport.stopRun(runId);
      const end: SavedTerminal = await (await replyRequest(io, { action: 'stop', input: { id: appId, threadId: currentThread(), runId } }, { signal: AbortSignal.timeout(12_000) })).json();
      terminals.get(runId)?.(end);
    },
    startRun: bindStartRun(ports.reply, { recordPendingSave, config, transport, replyInput, follow }),
  };
}
