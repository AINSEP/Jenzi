import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import { redactSecrets, resolveApproval, ToolInputError } from '@jini-ai/core';
import type { NativeFolderPicker } from '@jini-ai/cms/fs-files/native-folder-picker';
import type { AgentEvent } from '@jini-ai/chat/core';
import { createSseStream } from '@jini-ai/core/contracts/server';
import { createInactivityWatchdog } from '@jini-ai/daemon';
import { sendWebResponse } from '@jini-ai/http-kit/node-bridge';
import { createConfirmationStore, renderConfirmationDocument } from '@jini-ai/ui/mcp-ui/surfaces';
import { appIdPattern, engineNames, phonePreviewOperation, type AgentReply, type EngineId, type EngineSelection, type PreviewObservation, type PreviewRuntimeReport, type WindowEvent } from '../src/shared/contracts.ts';
import { maxPreviewErrorLength, redactPreviewMessage } from '../src/shared/preview-errors.mjs';
import { designId } from './design/store.ts';
import { createAgentRuntime } from './agent.ts';
import { createChatHistory } from './chat-history.ts';
import { attachedFolders, bindFolders, FolderPickerBusy } from './folders.ts';
import { createChatAttachments } from './chat-attachments.ts';
import { reporter, routeHost } from './daemon-http.ts';
import { BadRequest, createProjectTools, object, string, type AgentToolScope } from './project-tools.ts';
import { expoRegistry, ExpoSetupRequired } from './expo-cache.ts';
import type { LinkedPreviewListeners } from './linked.ts';
import { turnPageContext } from './page-context.ts';
import type { PortPlan } from './port-plan.ts';
import { expoDependencies } from './starter.ts';
import { createWorkspaceTerminal } from './terminal.ts';

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > 512_000) throw new BadRequest('Request is too large.');
    chunks.push(chunk);
  }
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks))); }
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
export function createApi({ dataDir, repoRoot, origin, folderPicker, portPlan, linkedPreview, agyConfigHome }: {
  dataDir: string; repoRoot: string; origin: string; folderPicker: NativeFolderPicker; portPlan: PortPlan;
  linkedPreview?: LinkedPreviewListeners; agyConfigHome?: string;
}) {
  type Offer = { revision?: string; reportsErrors: boolean };
  type Shown = { version: number; visible: boolean; order: number; artifact: Offer };
  type PreviewConnection = {
    id: string; windowId?: string; offers: Map<number, Offer>; shown?: Shown;
    errors: (PreviewRuntimeReport & { revision: string })[];
    lease: ReturnType<ReturnType<typeof createProjectTools>['openPreviewView']>;
    stopWatching: () => void;
    notify?: () => void; disconnect?: () => void; expiry?: NodeJS.Timeout;
  };
  const previewViews = new Map<string, PreviewConnection>();
  let shownOrder = 0;

  function previewObservation(id: string, windowId?: string): PreviewObservation {
    let latest: (Shown & Pick<PreviewConnection, 'errors'>) | undefined;
    for (const view of previewViews.values()) {
      if (view.id !== id || !view.notify || !view.shown?.visible || !view.shown.artifact.revision
        || (windowId !== undefined && view.windowId !== windowId)) continue;
      // Direct callers without a window can observe only an unambiguous view.
      if (latest && windowId === undefined) return { shownRevision: null, observed: false, runtimeErrors: [] };
      if (!latest || view.shown.order > latest.order) latest = { ...view.shown, errors: view.errors };
    }
    const shownRevision = latest?.artifact.revision ?? null;
    const observed = Boolean(latest?.artifact.reportsErrors);
    return { shownRevision, observed, runtimeErrors: latest && observed
      ? latest.errors.filter(row => row.revision === shownRevision).map(({ kind, message }) => ({ kind, message }))
      : [] };
  }
  const notifyWorkspace = (id: string) => {
    for (const view of previewViews.values()) if (view.id === id) view.notify?.();
  };
  const projects = createProjectTools(dataDir, origin, notifyWorkspace, portPlan, linkedPreview, previewObservation);
  const history = createChatHistory(dataDir, projects.readApp);
  const folders = bindFolders(folderPicker);
  const agents = createAgentRuntime(dataDir, repoRoot, projects, portPlan, { agyConfigHome });
  const attachments = createChatAttachments(dataDir, origin);
  const terminals = createWorkspaceTerminal({ origin, projectRoot: projects.root });
  const shutdown = new AbortController();
  const pending = new Set<Promise<void>>();
  const { scheduler } = routeHost(() => Number(new URL(origin).port));
  const activeRuns = new Set<string>();
  const workspaceApprovals = new Map<string, { windowId: string; answer: (approved: boolean) => void }>();
  function workspaceConfirmation(windowId: string, signal: AbortSignal, emit: (event: WindowEvent) => void): NonNullable<AgentToolScope['onConfirm']> {
    return async ({ title, description, details }) => {
      const token = randomUUID();
      const params = { token, windowId };
      const toolName = 'workspace.confirmation_answer';
      try {
        const answer = await resolveApproval({ signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]), askHuman: () => new Promise(resolve => {
          workspaceApprovals.set(token, { windowId, answer: approved =>
            resolve(approved ? { confirmed: true } : { confirmed: false, reason: 'declined' }) });
          emit({ type: 'confirmation', token, html: renderConfirmationDocument({ title, description, details,
            confirm: { label: 'Allow once', toolName, params: { ...params, decision: 'approve' } },
            cancel: { label: 'Deny', toolName, params: { ...params, decision: 'deny' } },
          }) });
        }) });
        return answer.confirmed ? 'confirm' : 'deny';
      } finally {
        if (workspaceApprovals.delete(token)) emit({ type: 'confirmation', token });
      }
    };
  }
  const sdkApprovals = createConfirmationStore();
  const agyApprovals = createConfirmationStore();
  const agyBinding = { action: 'install-antigravity-connectors', owner: 'jenzi-operator' } as const;

  async function agySetup(tool: string, input: Record<string, unknown>, signal: AbortSignal) {
    if (tool === 'agent.agy_setup_offer') {
      if (await agents.agySetup.approved()) return {};
      const { token } = agyApprovals.mint({ binding: agyBinding, summary: 'Let Antigravity use Jenzi tools?' });
      return { token };
    }
    if (input.decision !== 'approve' && input.decision !== 'cancel') throw new BadRequest('Choose Allow once or Cancel.');
    signal.throwIfAborted();
    if (!agyApprovals.redeem({ token: string(input.token, 64), binding: agyBinding }).ok) {
      throw new BadRequest('This Antigravity setup request expired or was already answered. Send the message again for a new card.');
    }
    if (input.decision === 'approve') await agents.agySetup.install(signal);
    return {};
  }

  async function expoSetup(tool: string, input: Record<string, unknown>, signal: AbortSignal) {
    const id = string(input.id, 36);
    if (!appIdPattern.test(id)) throw new BadRequest('Invalid app ID.');
    const { platform } = await projects.readApp(id);
    if (platform !== 'expo' && platform !== 'linked') throw new BadRequest('This is not an Expo workspace.');
    const binding = { appId: id, action: 'install-expo-preview-sdk:' + platform, version: expoDependencies.expo, registry: expoRegistry };
    if (tool === 'workspace.expo_offer') {
      if (await projects.expoInstalled(platform)) return {};
      const summary = 'Download Expo preview dependencies?';
      const { token } = sdkApprovals.mint({ binding, summary });
      return { html: renderConfirmationDocument({
        title: summary,
        description: 'Jenzi needs these packages for Expo web and phone previews. This one-time download does not change your project files.',
        details: [{ label: 'SDK', value: `Expo SDK ${expoDependencies.expo}` }, { label: 'Source', value: expoRegistry },
          { label: 'Packages', value: platform === 'linked' ? 'Linked Web + Expo starter lockfile' :
            Object.entries(expoDependencies).map(([name, version]) => `${name}@${version}`).join(', ') },
          { label: 'Cost', value: 'No package fee. npm resolves transitive dependencies and uses your network and disk.' }],
        confirm: { label: 'Download once', toolName: 'workspace.expo_answer', params: { id, token, decision: 'download' } },
        cancel: { label: 'Cancel', toolName: 'workspace.expo_answer', params: { id, token, decision: 'cancel' } },
      }) };
    }
    if (input.decision !== 'download' && input.decision !== 'cancel') throw new BadRequest('Choose Download once or Cancel.');
    signal.throwIfAborted();
    if (!sdkApprovals.redeem({ token: string(input.token, 64), binding }).ok) {
      throw new BadRequest('This download request expired or was already answered. Open a new approval card.');
    }
    if (input.decision === 'download') {
      try { await projects.installApprovedExpo(platform, signal); }
      catch (error) { throw new ToolInputError({ message: (error as Error).message }); }
      notifyWorkspace(id);
    }
    return {};
  }

  function streamPreviewChanges(request: IncomingMessage, response: ServerResponse) {
    if (shutdown.signal.aborted) return json(response, 503, { error: 'Jenzi is shutting down.' });
    const params = new URL(request.url ?? '/', origin).searchParams;
    const id = params.get('app');
    const viewId = params.get('view') ?? randomUUID();
    const windowId = params.get('window') ?? undefined;
    if (!id || !appIdPattern.test(id) || !appIdPattern.test(viewId) || (windowId !== undefined && !appIdPattern.test(windowId))) {
      return json(response, 400, { error: 'Invalid preview view.' });
    }
    let view = previewViews.get(viewId);
    if (view && (view.id !== id || view.windowId !== windowId)) return json(response, 400, { error: 'Invalid preview view.' });
    if (!view) {
      if (previewViews.size >= 24) return json(response, 503, { error: 'Too many open preview views.' });
      view = { id, windowId, errors: [], offers: new Map(), lease: projects.openPreviewView(), stopWatching: projects.watchSource(id) };
      previewViews.set(viewId, view);
    }
    const connection = view;
    const disconnectPrevious = connection.disconnect;
    clearTimeout(connection.expiry);
    const controller = new AbortController();
    response.once('close', () => controller.abort());
    const signal = AbortSignal.any([controller.signal, shutdown.signal]);
    const stream = createSseStream<{ kind: string; opaqueCursor: string }>({ scheduler }, {
      signal, maxQueuedEvents: 8, formatEvent: () => 'data: changed\n\n',
      onClose: () => {
        if (connection.notify !== notify || shutdown.signal.aborted) return;
        connection.notify = undefined;
        connection.disconnect = undefined;
        // EventSource reconnects with the same view ID. Do not unpin its still-visible iframe.
        connection.expiry = setTimeout(() => {
          previewViews.delete(viewId);
          connection.stopWatching();
          void connection.lease.close().catch((error: unknown) => {
            reporter.record({ error, step: 'Release Expo preview pin', operation: 'jenzi.preview' });
          });
        }, 30_000).unref();
      },
    });
    const notify = () => stream.send({ event: { kind: 'changed', opaqueCursor: '' } });
    connection.notify = notify;
    connection.disconnect = () => controller.abort();
    disconnectPrevious?.();
    const task = sendWebResponse({ response: stream.response, res: response });
    pending.add(task);
    void task.catch(() => controller.abort()).finally(() => pending.delete(task));
    notify();
  }

  async function previewAction(tool: string, input: Record<string, unknown>, signal: AbortSignal) {
    const id = string(input.id, 36);
    const view = previewViews.get(string(input.viewId, 36));
    if (!view || view.id !== id) throw new BadRequest('Reconnect the preview view and try again.');
    if (tool === 'workspace.preview') {
      const preview = await projects.dispatch('workspace.preview', { id }, signal);
      const { artifact } = preview;
      const url = artifact && 'expoUrl' in artifact ? artifact.expoUrl : undefined;
      const leaseVersion = await view.lease.offer(url, signal);
      view.offers.set(leaseVersion, { revision: artifact?.revision,
        reportsErrors: Boolean(artifact && ('html' in artifact || artifact.webUrl)) });
      return { ...preview, leaseVersion };
    }
    const version = input.leaseVersion;
    if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1) throw new BadRequest('Invalid preview version.');
    const artifact = view.offers.get(version);
    // An older acknowledgement or report can arrive after the shell has replaced its frame.
    if (!artifact) return {};
    if (tool === 'workspace.preview_shown') {
      const order = ++shownOrder;
      await view.lease.shown(version, signal);
      if (!view.shown || version > view.shown.version || version === view.shown.version && order > view.shown.order) {
        view.shown = { version, visible: input.visible !== false, order, artifact };
        for (const offered of view.offers.keys()) if (offered < version) view.offers.delete(offered);
      }
      return {};
    }
    if (artifact.reportsErrors && artifact.revision && artifact.revision === input.revision) {
      const { kind, message } = object(input.report);
      if (kind !== 'error' && kind !== 'unhandledrejection') throw new BadRequest('Invalid preview report.');
      const clean = redactPreviewMessage(redactSecrets({ input: string(message, maxPreviewErrorLength) }), maxPreviewErrorLength);
      if (clean) {
        view.errors.push({ revision: artifact.revision, kind, message: clean });
        if (view.errors.length > 20) view.errors.shift();
      }
    }
    return {};
  }

  async function reply(input: Record<string, unknown>, requestSignal: AbortSignal, onEvent: (event: AgentEvent) => void, receivedAt: number, onWindowEvent?: (event: WindowEvent) => void): Promise<AgentReply> {
    const selection = engineSelection(input.selection);
    const prompt = string(input.prompt, 60_000).trim();
    if (!prompt) throw new BadRequest('Enter a message.');
    const id = input.id === undefined ? undefined : string(input.id, 36);
    const windowId = input.windowId === undefined ? undefined : string(input.windowId, 36);
    if (windowId !== undefined && !appIdPattern.test(windowId)) throw new BadRequest('Invalid shell window.');
    const threadId = input.threadId === undefined ? undefined : string(input.threadId, 36);
    if (threadId !== undefined && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(threadId)) throw new BadRequest('Invalid chat thread.');
    const message = input.message === undefined ? undefined : string(input.message, 60_000);
    const previousReplyId = input.previousReplyId === undefined ? undefined : string(input.previousReplyId, 128);
    const replyId = input.replyId === undefined ? undefined : string(input.replyId, 128);
    const replyLength = input.replyLength === 'short' || input.replyLength === 'detailed' ? input.replyLength : undefined;
    const conversationId = threadId && `${id ?? 'jenzi'}/${threadId}`;
    const runKey = conversationId ?? randomUUID();
    if (activeRuns.has(runKey)) throw new BadRequest('Wait for the current turn in this thread to finish.');
    if (activeRuns.size >= 4) throw new BadRequest('Four chat runs are active. Wait for one to finish.');
    activeRuns.add(runKey);
    const idle = new AbortController();
    const watchdog = createInactivityWatchdog({ timeoutMs: 180_000,
      onTimeout: () => idle.abort(new Error('The engine made no progress for three minutes.')) });
    const signal = AbortSignal.any([requestSignal, idle.signal]);
    const onProgress = () => { if (!signal.aborted) watchdog.noteActivity({}); };
    const scope: AgentToolScope = { replyLength, onLanding: onWindowEvent, windowId, userMessage: message ?? prompt,
      pageContext: windowId ? turnPageContext(input.pageContext) : null, preferSubagents: input.preferSubagents !== false };
    const attachmentRunId = randomUUID();
    if (windowId && onWindowEvent) scope.onConfirm = workspaceConfirmation(windowId, signal, onWindowEvent);
    let result: AgentReply = { text: '' };
    try {
      if (id) {
        try { scope.designTurn = await projects.design.beginTurn(id); }
        catch (error) { reporter.record({ error, step: 'Read Design turn baseline', operation: 'jenzi.design' }); }
      }
      const paths = await attachedFolders(input.folders);
      scope.folders = paths;
      const upload = await attachments.claim(input.attachmentRefs, attachmentRunId, signal);
      const folderNote = paths.length ? '\n\nFolders attached by the user (local paths): ' + JSON.stringify(paths) : '';
      const note = (upload?.notice ?? '') + folderNote;
      const approved = paths.length ? { ...upload?.fields, extraAllowedDirs: paths } : upload?.fields;
      const text = await agents.run({ workspaceId: id, selection, prompt: prompt + note, message: message === undefined ? undefined : message + note,
        attachments: approved, conversationId, previousReplyId, replyId, receivedAt, scope, signal, onEvent, onProgress });
      result = { text, workspace: scope.workspace?.updated, app: scope.workspace?.renamedApp };
    } catch (error) {
      const message = idle.signal.aborted ? (idle.signal.reason as Error).message
        : error instanceof Error ? error.message : 'The engine failed.';
      if (!requestSignal.aborted) reporter.record({ error, step: 'Run engine', operation: 'jenzi.chat' });
      result = { text: '', error: message, workspace: scope.workspace?.updated, app: scope.workspace?.renamedApp };
    } finally {
      watchdog.cancel({});
      if (id && scope.designTurn?.edits.size && !shutdown.signal.aborted) {
        try {
          await projects.design.finishTurn(id, scope.designTurn, AbortSignal.any([shutdown.signal, AbortSignal.timeout(5_000)]));
        } catch (error) {
          reporter.record({ error, step: 'Save Design turn history', operation: 'jenzi.design' });
        }
      }
      activeRuns.delete(runKey);
      if (input.attachmentRefs !== undefined) await attachments.cleanup(attachmentRunId).catch((error: unknown) => {
        reporter.record({ error, step: 'Release chat attachments', operation: 'jenzi.chat' });
      });
    }
    return result;
  }

  async function streamReply(input: Record<string, unknown>, response: ServerResponse, signal: AbortSignal, receivedAt: number) {
    let cursor = 0;
    const stream = createSseStream<{ kind: string; opaqueCursor: string; data: unknown }>({ scheduler }, { signal, formatEvent: ({ event }) =>
      `id: ${event.opaqueCursor}\nevent: ${event.kind}\ndata: ${JSON.stringify(event.data)}\n\n` });
    function send(kind: string, data: unknown) {
      stream.send({ event: { kind, data, opaqueCursor: String(++cursor) } });
    }
    const output = sendWebResponse({ response: stream.response, res: response });
    let landing: Extract<WindowEvent, { type: 'navigate' | 'history' }> | undefined;
    try {
      const result = await reply(input, signal, (event) => send('agent', event), receivedAt,
        input.windowEvents === true && input.windowId ? (event) => {
          if (event.type === 'navigate' || event.type === 'history') landing = event;
          else send('window', event);
        } : undefined);
      if (result.workspace) send('workspace', result.workspace);
      if (result.app) send('app', result.app);
      if (result.error) send('error', { message: result.error });
      else {
        if (landing) send('window', landing);
        send('end', {});
      }
    } catch (error) {
      send('error', { message: error instanceof Error ? error.message : 'The engine failed.' });
    } finally {
      stream.end();
      await output;
    }
  }

  function handle(request: IncomingMessage, response: ServerResponse, next: () => void) {
    const receivedAt = Date.now();
    const isTool = request.url === '/api/tools/call';
    const isPreview = request.url?.startsWith('/api/preview/changes?');
    const isTerminal = /^\/api\/terminals(?:[/?]|$)/.test(request.url ?? '');
    const isAttachment = /^\/api\/attachments(?:\?|$)/.test(request.url ?? '');
    const isDesign = /^\/api\/design\/(?:asset|capture)(?:\?|$)/.test(request.url ?? '');
    if (!isTool && !isPreview && !isTerminal && !isAttachment && !isDesign) return next();
    const fromShell = request.headers.origin === origin ||
      ((isPreview || isTerminal || isDesign) && request.method === 'GET' && request.headers['sec-fetch-site'] === 'same-origin');
    if (request.headers.host !== new URL(origin).host || !fromShell) {
      json(response, 403, { error: 'This action requires the local Jenzi shell.' });
      return;
    }
    if (isDesign) {
      const controller = new AbortController();
      response.once('close', () => controller.abort());
      const signal = AbortSignal.any([controller.signal, shutdown.signal]);
      const task = (async () => {
        const { pathname, searchParams: params } = new URL(request.url ?? '/', origin);
        try {
          if (pathname === '/api/design/capture' && request.method === 'POST') {
            await projects.design.captures.complete(params.get('request') ?? '', params.get('view') ?? '', request);
            if (!response.destroyed) json(response, 200, {});
            return;
          }
          if (pathname !== '/api/design/asset') return json(response, 405, { error: 'Unsupported Design request.' });
          const id = designId(params.get('app'), 'app');
          const board = designId(params.get('board'), 'board');
          if (request.method === 'GET') {
            const { asset, bytes } = await projects.design.assets.read(id, board, params.get('asset'));
            response.writeHead(200, { 'Content-Type': asset.mimeType, 'Cache-Control': 'private, max-age=86400, immutable',
              'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' }).end(bytes);
          } else if (request.method === 'POST') {
            const asset = await projects.design.assets.add(id, board, params.get('name') ?? '', request, signal);
            if (!response.destroyed) json(response, 200, asset);
          } else json(response, 405, { error: 'Unsupported Design request.' });
        } catch (error) {
          if (!response.destroyed) json(response, error instanceof ToolInputError ? 400 : 500,
            { error: error instanceof ToolInputError ? error.message : 'Jenzi could not finish the Design request.' });
        }
      })();
      pending.add(task);
      void task.finally(() => pending.delete(task));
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
        if (tool === phonePreviewOperation) {
          if (request.headers['sec-fetch-site'] !== 'same-origin') return json(response, 403, { error: 'Open the QR in the local preview.' });
          const id = string(input.id, 36);
          if (!appIdPattern.test(id)) throw new BadRequest('Invalid app ID.');
          try {
            await projects.openPhonePreview(id, signal, (url) => {
              response.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
              response.write(JSON.stringify({ url }) + '\n');
            });
            if (!response.destroyed) response.end();
          } catch (error) {
            if (error instanceof ExpoSetupRequired) throw new BadRequest(error.message);
            throw error;
          }
          return;
        }
        if (tool === 'workspace.confirmation_answer') {
          if (request.headers['sec-fetch-site'] !== 'same-origin') return json(response, 403, { error: 'Use the approval card in the local Jenzi chat.' });
          const token = string(input.token, 36);
          const offer = workspaceApprovals.get(token);
          if (!offer || offer.windowId !== input.windowId) throw new BadRequest('This approval is not active in this window.');
          if (input.decision !== 'approve' && input.decision !== 'deny') throw new BadRequest('Choose Allow once or Deny.');
          signal.throwIfAborted();
          workspaceApprovals.delete(token);
          offer.answer(input.decision === 'approve');
          return json(response, 200, {});
        }
        if (tool === 'workspace.expo_offer' || tool === 'workspace.expo_answer') {
          // Neither delegated tools nor preview iframes can request or answer this owner-shell card.
          if (request.headers['sec-fetch-site'] !== 'same-origin') return json(response, 403, { error: 'Use the local preview approval card.' });
          const result = await expoSetup(tool, input, signal);
          if (!response.destroyed) json(response, 200, result);
          return;
        }
        if (tool === 'agent.agy_setup_offer' || tool === 'agent.agy_setup_answer') {
          // Owner-shell actions only. These are not registered as delegated MCP tools.
          if (request.headers['sec-fetch-site'] !== 'same-origin') return json(response, 403, { error: 'Use the approval card in the local Jenzi chat.' });
          const result = await agySetup(tool, input, signal);
          if (!response.destroyed) json(response, 200, result);
          return;
        }
        if (tool === 'agent.reply' && request.headers.accept === 'text/event-stream') {
          await streamReply(input, response, signal, receivedAt);
          return;
        }
        if (tool === 'workspace.preview_errors' && request.headers['sec-fetch-site'] !== 'same-origin') {
          return json(response, 403, { error: 'Preview reports must come from the local shell.' });
        }
        if (tool === 'design.view.read' || tool === 'design.view.open') {
          if (request.headers['sec-fetch-site'] !== 'same-origin') return json(response, 403, { error: 'Open the board in the local Design view.' });
          const id = designId(input.id, 'app');
          const result = tool === 'design.view.read' ? await projects.design.readView(id)
            : await projects.design.openView(id, input.boardId, signal);
          if (!response.destroyed) json(response, 200, result);
          return;
        }
        const result = tool === 'agent.inventory' ? await agents.inventory(input.rescan === true, signal)
          : tool === 'agent.reply' ? await reply(input, signal, () => {}, receivedAt)
          : typeof tool === 'string' && tool.startsWith('chat.') ? await history.dispatch(tool, input)
          : typeof tool === 'string' && tool.startsWith('folders.') ? await folders(tool, input)
          : tool === 'workspace.preview_errors' || tool === 'workspace.preview_shown' || (tool === 'workspace.preview' && input.viewId !== undefined)
            ? await previewAction(tool, input, signal) : await projects.dispatch(tool, input, signal);
        if (!response.destroyed) json(response, 200, result);
      } catch (error) {
        if (response.destroyed) return;
        if (response.headersSent) { response.destroy(); return; }
        const status = error instanceof FolderPickerBusy ? 409 : error instanceof BadRequest || error instanceof ToolInputError ? 400 : 422;
        if (status === 422) reporter.record({ error, step: 'Execute action', operation: 'jenzi.tools' });
        json(response, status, { error: error instanceof Error ? error.message : 'The action failed.' });
      }
    })();
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }

  return { handle, readApp: projects.readApp, async close() {
    shutdown.abort();
    for (const view of previewViews.values()) clearTimeout(view.expiry);
    await Promise.allSettled([terminals.close(), agents.dispose(), ...pending]);
    try { await projects.close(); }
    finally { previewViews.clear(); history.close(); await attachments.close(); }
  } };
}
