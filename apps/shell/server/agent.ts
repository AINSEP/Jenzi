import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgentRuntimeBindings, createNativeAgentRuntime } from '@jini-ai/agent-runtime';
import { redactSecrets, type Principal, type ToolRegistry } from '@jini-ai/core';
import { pathContains } from '@jini-ai/core/primitives';
import type { ChatMessage } from '@jini-ai/chat/core';
import { translateRunAgentPayload } from '@jini-ai/chat/core/run-events';
import type { AgentEvent } from '@jini-ai/core/contracts/site/chat-core';
import { createInMemoryEventLog } from '@jini-ai/daemon';
import { createAssistantHost, type ApprovedAttachments, type AssistantHost, type AssistantHostRequired } from '@jini-ai/daemon/host';
import { selectRunHistoryPrompt } from '@jini-ai/daemon/run-start-decisions';
import { createJsonConversationStore } from '@jini-ai/daemon/host/store/json';
import { createNodeCredentialCrypto } from '@jini-ai/daemon/run-credentials';
import { extractSessionRefFromEndEvent, resolveResumeSessionField } from '@jini-ai/daemon/session-coordination';
import { createAtomicWriterPort, createFileLockPort } from '@jini-ai/node-adapters/fs';
import { createProcessControlPort, nodeCommandShell, nodeSpawnPort } from '@jini-ai/node-adapters/process';
import { backupOriginalOnce, withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { createDurableJsonFile, createNodeDurableJsonPorts } from '@jini-ai/platform/fs/durable-json';
import { listProcessSnapshots, stopProcesses, waitForProcessExit } from '@jini-ai/platform/process';
import { buildToolCatalogQuery, createMemoryCatalogStoreFactory } from '@jini-ai/registry/tool-catalog-builder';
import { engineNames, type AgentInventory, type EngineId, type EngineSelection } from '../src/shared/contracts.ts';
import { launchOptions } from '../src/shared/engine-policy.ts';
import { createAgentSessions, sessionKey } from './agent-sessions.ts';
import { loadJenziGuidance, ownerApprovalInstruction, resultLandingInstruction } from './agent-guidance.ts';
import { agyBridgeServer, ainsepServer, createAgySetup } from './agy-setup.ts';
import { ainsepInstall, discoverAinsep, requestsAinsep } from './ainsep-discovery.mjs';
import { bindCodexSessionStore } from './codex-session-store.ts';
import { createAssistantBridge, reporter, versions } from './daemon-http.ts';
import type { PortPlan } from './port-plan.ts';
import { engineToolCatalog, type AgentToolScope, type createProjectTools } from './project-tools.ts';

export const operator: Principal = { id: 'jenzi-operator', roles: ['owner'] };
const engineIds = Object.keys(engineNames) as EngineId[];
const instructions = [
  'You are the Jenzi assistant. You have full access to your native CLI tools, including the shell and direct file edits.',
  'The Jini MCP bridge is also available. Find Jenzi tools with search_tools and describe_tool, use execute_readonly_delegated_tool for reads and execute_delegated_tool for writes.',
  ownerApprovalInstruction,
  resultLandingInstruction,
].join(' ');
const workspaceInstructions = [
  'Your working directory is the app project. Use workspace.rename_app to rename the current app. Edit its files directly or use workspace.read and workspace.write_files. If you mix both, list the workspace with workspace.read before writing with the typed tool.',
  'For an empty workspace, set platform to expo through workspace.write_files if switching from React to Expo. For React web, include src/main.jsx mounting into #root.',
  'In Expo, write src/App.tsx with a default component using React Native views and src/hooks.ts for shareable hooks and logic. Jenzi supplies the pinned Expo package and entry point for Preview.',
  'Keep application logic in src/hooks.ts and keep views focused on rendering. Use relative imports for local files. Keep the current platform on follow-up edits.',
  'Check your build and preview with workspace.build or workspace.refresh_preview. Fix errors before reporting success and preserve unrelated behavior.',
].join(' ');
const replyGuidance = {
  short: 'Keep the reply concise and lead with the result.',
  detailed: 'Give a thorough answer with relevant context and concrete details.',
};

/** Preserve streamed tokens and separate prose blocks interrupted by a tool call. */
export function joinAssistantDelta(text: string, delta: string, afterTool: boolean) {
  return afterTool && text && !/\s$/.test(text) && !/^\s/.test(delta) ? '\n\n' + delta : delta;
}

function toolCatalog(registry: Pick<ToolRegistry, 'list'>) {
  return buildToolCatalogQuery({
    source: { list: () => registry.list({}) },
    classifier: { classify: () => 'jenzi' },
    enricher: { authoredDescription: ({ description }) => description, indexedDescription: ({ description }) => description },
    storeFactory: createMemoryCatalogStoreFactory({}), clock: { nowMs: Date.now },
  }, { includeSearchKeywords: false, includeDoc2query: false });
}

type Host = AssistantHost<AgentToolScope>;
type HostBindings = AssistantHostRequired<AgentToolScope, undefined, ChatMessage>;
type AinsepSpec = NonNullable<Awaited<ReturnType<typeof discoverAinsep>>>;
type AttemptTiming = { mode: 'fresh' | 'resume'; runId?: string; spawnAt?: number; mcpReadyAt?: number; firstTextAt?: number; usedBrowser?: true;
  completionAt?: number; browserRequested: boolean; ainsep?: AinsepSpec; agyApproved: boolean; onProgress: () => void };
const ainsepGuidance = 'Use AINSEP for any logged-in browsing. Use browser_handoff when the user must log in or type something sensitive. Ask first before posting, sending, buying or deleting.';

function withAinsepArgs(agentId: string, args: string[], spec: AinsepSpec | undefined) {
  if (!spec) return args;
  if (agentId === 'codex') return ['-c', `mcp_servers.${ainsepServer}={command=${JSON.stringify(spec.command)},args=${JSON.stringify(spec.args)}}`, ...args];
  if (agentId !== 'claude') return args;
  const config = JSON.stringify({ mcpServers: { [ainsepServer]: spec } });
  const existing = args.indexOf('--mcp-config');
  return existing < 0 ? [...args, '--mcp-config', config] : [...args.slice(0, existing + 2), config, ...args.slice(existing + 2)];
}

function isInsideRepo(repo: string, target: string) {
  return pathContains({ root: repo.normalize('NFC'), target: target.normalize('NFC') },
    { separator: sep as '/' | '\\', caseSensitive: false });
}

/** Keep the CLI's instruction discovery outside the repo, regardless of the profile's state path. */
export async function ensureAgentWorkDir(dataDir: string, repoRoot: string) {
  const [repo, home] = await Promise.all([realpath(repoRoot), realpath(homedir())]);
  const profile = createHash('sha256').update(dataDir).digest('hex').slice(0, 24);
  const directory = join(home, `.jenzi-agent-${profile}`);
  if (isInsideRepo(repo, directory)) throw new Error('Jenzi needs an agent working directory outside its repository.');
  await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'EEXIST') throw error;
  });
  const info = await lstat(directory);
  if (!info.isDirectory()) {
    throw new Error('Jenzi needs an agent working directory outside its repository (no symbolic links).');
  }
  if (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077) !== 0)) {
    throw new Error('The Jenzi agent working directory must be private and owned by the current user.');
  }
  const resolved = await realpath(directory);
  if (isInsideRepo(repo, resolved)) throw new Error('Jenzi needs an agent working directory outside its repository.');
  return resolved;
}

/** Use the same native-runtime and assistant host composition as Tovu desktop. */
export function createAgentRuntime(dataDir: string, repoRoot: string, projects: ReturnType<typeof createProjectTools>, portPlan: PortPlan,
  { agyConfigHome = homedir() }: { agyConfigHome?: string } = {}) {
  const env = { ...process.env };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  const runtime = createNativeAgentRuntime({ env });
  const stateDir = join(dataDir, 'agent');
  const sessions = createAgentSessions(stateDir);
  const receipts = join(stateDir, 'mcp-ready');
  const connector = (script: string) => ({ command: process.execPath,
    args: [fileURLToPath(new URL(script, import.meta.url))],
    env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {} as Record<string, string> });
  const bridge = connector('./mcp-observer.mjs');
  const agySetup = createAgySetup({ stateDir, configHome: agyConfigHome,
    connectors: { [agyBridgeServer]: bridge, [ainsepServer]: connector('./ainsep-agy.mjs') } });
  const attemptTiming = new AsyncLocalStorage<AttemptTiming>();
  const bindingsWithCodex = bindCodexSessionStore(createAgentRuntimeBindings({ runtime }), dataDir, env.CODEX_HOME);
  const agentRuntime: typeof bindingsWithCodex = {
    ...bindingsWithCodex,
    strategies: { ...bindingsWithCodex.strategies, for(input) {
      const slots = bindingsWithCodex.strategies.for(input);
      if (input.def.id !== 'antigravity') return slots;
      // Keep env-passthrough, but setup is the card's job. The default hook
      // would write to the real settings file and grant the wrong server name.
      const { mcpBridge: _personalSettingsWriter, ...remaining } = slots;
      return remaining;
    } },
    defs: {
      ...bindingsWithCodex.defs,
      get(input) {
        const def = bindingsWithCodex.defs.get(input);
        if (!def || (def.id !== 'claude' && def.id !== 'codex')) return def;
        return { ...def, buildArgs: (...args) =>
          withAinsepArgs(def.id, def.buildArgs(...args), attemptTiming.getStore()?.ainsep) };
      },
    },
  };
  let host: Promise<Host> | undefined;

  async function startHost(workDir: string) {
    await mkdir(receipts, { recursive: true, mode: 0o700 });
    const file = createDurableJsonFile({ ...createNodeDurableJsonPorts({}), filePath: join(stateDir, 'conversations.json'),
      notices: { prefix: '[Jenzi]', lockTimeout: () => 'Jenzi conversation storage is busy.' } });
    const launch = { ...bridge, args: [...bridge.args, receipts] };
    const fileLock = createFileLockPort({ withFileLock });
    const writer = createAtomicWriterPort({ writeFileAtomicAsync, writeJsonFileAtomicAsync, backupOriginalOnce });
    const guidance = await loadJenziGuidance({ dataDir, repoRoot, ownerId: operator.id }).catch(() => {
      console.warn('[Jenzi] Local guidance is unavailable. Chat and workspace tools are still available.');
      return { registrations: [], toolIds: [], prompt: '' };
    });
    let runScope: ((input: { runId: string }) => AgentToolScope | null) | undefined;
    const bindings: HostBindings = {
      app: createAssistantBridge(portPlan),
      identity: { principal: operator, contextRef: 'jenzi-chat', auditWorkspaceId: 'jenzi' },
      run: {
        workDir, ensureDirectory: async () => { await ensureAgentWorkDir(dataDir, repoRoot); },
        eventLog: createInMemoryEventLog({}), lifecycleOptions: { maxTerminalRuns: 24, dropEventsOnEviction: true },
        hostEnv: runtime.hostEnv, agentRuntime,
        runtime: {
          spawn: (input, options) => {
            const timing = attemptTiming.getStore();
            const child = nodeSpawnPort(input, timing?.agyApproved
              ? { ...options, env: { ...options?.env, JENZI_MCP_RECEIPTS: receipts,
                ...(timing.ainsep ? { JENZI_AINSEP_RUN: '1' } : {}) } } : options);
            if (timing) child.once('spawn', () => { timing.spawnAt ??= Date.now(); timing.onProgress(); });
            return child;
          },
          commandShell: nodeCommandShell({ env: runtime.hostEnv }),
          processes: createProcessControlPort({ functions: { listProcessSnapshots, stopProcesses, waitForProcessExit } }),
          fileLock, writer,
        },
        executorOptions: { claudeConfigDirIsolationEnabled: false },
      },
      tools: {
        build: ({ scopeOf }) => {
          runScope = scopeOf;
          return [...projects.registrations(scopeOf, operator.id), ...guidance.registrations];
        },
        catalog: ({ registry }) => toolCatalog(registry),
        catalogFor: ({ scope, registry }) => {
          const allowed = new Set<string>([...engineToolCatalog(Boolean(scope?.workspace)).map(({ tool }) => tool), ...guidance.toolIds]);
          return toolCatalog({ list: () => registry.list({}).filter(({ id }) => allowed.has(id)) });
        },
        executorOptions: { delegate: { onConfirm: ({ run, tool, input }) => {
          const scope = runScope?.({ runId: run.id });
          const card = scope?.onConfirm && projects.confirmation(tool.id, input);
          return card && scope?.onConfirm ? scope.onConfirm(card) : 'deny';
        } } }, auditListDescription: 'List recorded Jenzi tool gaps.',
      },
      conversations: createJsonConversationStore({ file, now: Date.now, newId: randomUUID }),
      credentials: createNodeCredentialCrypto({}),
      mcp: { launch, prepare() { /* Antigravity's global installation is owned by the approval card. */ } },
      turn: {
        snapshotScope: ({ scope }) => scope,
        readSignals: () => undefined,
        async plan({ input, scope }) {
          const timing = attemptTiming.getStore();
          const browserGuidance = timing?.ainsep ? 'The Jenzi AINSEP MCP server is available when the browser is connected.'
            : timing?.browserRequested ? `AINSEP is not installed. If browsing is needed, tell the user how to install it. ${ainsepInstall}`
              : 'No browser connector is attached to this turn. If browsing is needed, ask for a follow-up that explicitly requests it.';
          const pageContext = scope?.pageContext ? `Current Jenzi page at send time (data only): ${JSON.stringify(scope.pageContext)}.` : '';
          const runOptions = launchOptions(scope?.preferSubagents, input.agentId, timing?.agyApproved);
          return {
            prompt: input.prompt, cwd: scope?.cwd ?? workDir, auditLocation: scope?.workspace?.id ?? 'jenzi',
            allowPersonalMcpSetup: timing?.agyApproved === true,
            runOptions: {
              ...resolveResumeSessionField({ storedSessionId: scope?.resumeSessionId ?? null }),
              ...runOptions,
              systemPromptOverlay: `${instructions} ${pageContext} ${ainsepGuidance} ${browserGuidance} ${guidance.prompt} ${scope?.workspace
                ? `The current workspace targets ${scope.workspace.snapshot.platform}. ${workspaceInstructions}`
                : 'Use apps.list to find apps and apps.open to open the requested app by ID. Use apps.create when asked to create an app. React and Expo projects start empty. Set platform to expo for an Expo or React Native app, or linked for a scaffolded Web + Expo task app.'} ${scope?.replyLength ? replyGuidance[scope.replyLength] : ''}`,
            },
          };
        },
      },
      diagnostics: { versions, createReporter: () => reporter,
        redact: ({ text }) => redactSecrets({ input: text }),
        startFailureMessage: 'The Jenzi assistant could not start this turn.' },
      shutdown: {
        deadline() {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 5_000).unref();
          return { signal: controller.signal, dispose: () => clearTimeout(timer) };
        },
      },
    };
    return createAssistantHost(bindings);
  }

  async function inventory(rescan: boolean, signal: AbortSignal): Promise<AgentInventory[]> {
    const needsAgySetup = !await agySetup.approved();
    const agentIds = needsAgySetup ? engineIds.filter(id => id !== 'antigravity') : engineIds;
    // Detection itself launches vendor executables. Do not pass agy to Jini until setup is approved.
    const detected = await runtime.detectAgents({ agentIds }, { force: rescan, signal });
    const agents: AgentInventory[] = detected.flatMap(({ id, available, authStatus, models, fullCliAccessNote: _note, ...info }) => !Object.hasOwn(engineNames, id) ? [] : [{
      ...info, id: id as EngineId, name: engineNames[id as EngineId], available, authStatus, models,
    }]);
    // Selectable so a first message can open the owner card, not a claim that agy is installed.
    if (needsAgySetup) agents.push({ id: 'antigravity', name: engineNames.antigravity, available: true, needsSetup: true });
    return agents;
  }

  /** Use Tovu's concrete-model projection, with the verified Sonnet ID as Claude's fallback. */
  async function launchSelection(selection: EngineSelection): Promise<EngineSelection> {
    if (selection.model && selection.model !== 'default') return selection;
    const { agentId } = selection;
    if (agentId === 'antigravity') return selection;
    const def = runtime.getAgentDef({ id: agentId });
    if (!def) return selection;
    const { catalog, defaultModelResolution } = await runtime.probeAgentModels({ def });
    if (defaultModelResolution?.status === 'resolved') return { ...selection, model: defaultModelResolution.id };
    if (agentId !== 'claude') return selection;
    const choices = catalog?.models.filter(({ identityKind }) => identityKind === 'concrete') ?? [];
    const sonnet = 'claude-sonnet-5-5';
    return { ...selection, model: choices.find(({ id }) => id === sonnet)?.id ?? choices[0]?.id ?? sonnet };
  }

  type Turn = {
    selection: EngineSelection; prompt: string; message?: string; conversationId?: string;
    previousReplyId?: string; replyId?: string; workspaceId?: string; receivedAt: number; scope: AgentToolScope;
    signal: AbortSignal; onEvent: (event: AgentEvent) => void; onProgress: () => void; attachments?: ApprovedAttachments;
  };

  type ObserveNativeTool = ReturnType<typeof projects.beginTurn>['observeNativeTool'];
  async function attempt(turn: Turn, daemon: Host, timing: AttemptTiming, resumeSessionId: string | null, observeNativeTool?: ObserveNativeTool) {
    const { selection: { agentId, model, reasoning }, conversationId, scope, signal, attachments, onEvent, onProgress } = turn;
    signal.throwIfAborted();
    const runPrompt = selectRunHistoryPrompt({ prompt: turn.message ?? turn.prompt, coldStartContext: turn.prompt,
      resumeSessionId: resumeSessionId ?? undefined, carriesOwnMemory: true });
    const currentScope = scope.workspace
      ? `Current Jenzi scope: ${scope.workspace.snapshot.platform} workspace ${scope.workspace.id}. You have full native access in its project folder. Its Jini workspace tools are also available.`
      : 'Current Jenzi scope: app lobby. You have full native access and can use apps.create to create a Jenzi project.';
    const prompt = resumeSessionId
      ? `${currentScope} ${scope.replyLength ? replyGuidance[scope.replyLength] : ''}\n\n${runPrompt}` : runPrompt;
    let activity = false;
    const { runId } = await attemptTiming.run(timing, () => daemon.startTurn({ agentId, prompt },
      { scope: { ...scope, resumeSessionId, onToolActivity: () => { activity = true; onProgress(); } },
        model, reasoning, conversationId, attachments }));
    timing.runId = runId;
    let cancellation: Promise<unknown> | undefined;
    const cancel = () => { cancellation ??= daemon.lifecycle.cancel({ runId }).catch((error: unknown) => {
      reporter.record({ error, step: 'Cancel turn', operation: 'jenzi.chat' });
    }); };
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    let text = '';
    let failure = '';
    let stderr = '';
    let afterTool = false;
    let sessionRef: string | undefined;
    try {
      const stream = await daemon.lifecycle.stream({ runId, onEvent: (event) => {
        const { kind, payload } = event;
        if (agentId === 'claude' && kind === 'agent' && (payload.type === 'tool_use' || payload.type === 'tool_result')) {
          observeNativeTool?.(payload);
        }
        if (kind === 'end') {
          sessionRef = extractSessionRefFromEndEvent({ event });
          timing.completionAt = event.ts;
        }
        if (kind === 'agent' && ['tool_use', 'tool_result', 'tool_input_delta', 'a2ui', 'mcp-ui'].includes(payload.type)) {
          activity = true;
          afterTool = true;
          onProgress();
        }
        if (kind === 'agent' && payload.type === 'tool_use' && (
          payload.name.startsWith(`mcp__${ainsepServer}__`) || /^(WebSearch|WebFetch|web_search)$/.test(payload.name)
          || (agentId === 'antigravity' && timing.ainsep && /^(?:mcp_jenzi[-_]ainsep_|browser_|list_connected_browsers$|select_browser$)/.test(payload.name))
        )) timing.usedBrowser = true;
        if (kind === 'agent' && (payload.type === 'text_delta' || payload.type === 'thinking_delta') && payload.delta) {
          onProgress();
        }
        if (kind === 'agent' && payload.type === 'text_delta' && payload.delta) {
          timing.firstTextAt ??= event.ts;
          const delta = joinAssistantDelta(text, payload.delta, afterTool).slice(0, 64_000 - text.length);
          afterTool = false;
          text += delta;
          if (delta) onEvent({ kind: 'text', text: delta });
        } else if (kind === 'agent' && ['tool_use', 'tool_result', 'thinking_delta', 'usage'].includes(payload.type)) {
          const translated = translateRunAgentPayload({ payload });
          if (translated) onEvent(translated);
        }
        if (kind === 'error' && payload.message) failure = payload.message;
        if (kind === 'stderr') stderr = (stderr + payload.chunk).slice(-4000);
      } });
      try {
        const status = await daemon.lifecycle.waitForTerminal({ runId }, { signal });
        signal.throwIfAborted();
        if (status.state === 'succeeded' && text.trim()) return { text, sessionRef };
        // DoItForMe only retries a failed resume that neither confirmed its ID nor did any work.
        if (resumeSessionId && status.state === 'failed' && sessionRef !== resumeSessionId && !text && !activity) {
          return { retry: true } as const;
        }
        const cliError = stderr.split('\n').reverse().find((line) => /^Error:|Operation not permitted|Not logged in/i.test(line.trim()));
        const detail = redactSecrets({ input: cliError && (!failure || /^Agent exited/.test(failure)) ? cliError : failure || stderr.trim() })
          .replace(/https?:\/\/[^\s"'<>]+/g, '[redacted URL]').trim().slice(0, 700);
        throw new Error(`${engineNames[agentId]}: ${detail || status.detail || `No reply (${status.state}).`}`);
      } finally {
        if (stream.kind === 'ok') stream.unsubscribe();
      }
    } finally {
      signal.removeEventListener('abort', cancel);
      if (signal.aborted) {
        await cancellation;
        await daemon.lifecycle.waitForTerminal({ runId }, { signal: AbortSignal.timeout(5_000) }).catch(() => {});
      }
      timing.completionAt ??= Date.now();
      const receipt = join(receipts, runId);
      const raw = await readFile(receipt, 'utf8').catch(() => '');
      if (/^\d+$/.test(raw)) timing.mcpReadyAt = Number(raw);
      await rm(receipt, { force: true }).catch(() => {});
    }
  }

  async function run(turn: Turn) {
    const { conversationId, previousReplyId, replyId, workspaceId, scope, signal, receivedAt } = turn;
    const isAgy = turn.selection.agentId === 'antigravity';
    const agyApproved = isAgy && await agySetup.approved();
    if (isAgy && !agyApproved) throw new Error('Approve Antigravity setup in the Jenzi chat before starting a turn.');
    let startRevision: number | undefined;
    let observeNativeTool: ObserveNativeTool | undefined;
    const timings: AttemptTiming[] = [];
    let binding: ReturnType<typeof sessions.begin>['binding'] | undefined;
    let completedSessionId: string | undefined;
    try {
      if (workspaceId) {
        const [cwd, repo] = await Promise.all([projects.root(workspaceId).then((path) => realpath(path)), realpath(repoRoot)]);
        if (isInsideRepo(repo, cwd)) throw new Error('Move Jenzi workspace data outside its repository before starting an engine.');
        const snapshot = await projects.readSource(workspaceId, signal);
        startRevision = snapshot.revision.generation;
        scope.cwd = cwd;
        const journal = projects.beginTurn(workspaceId, snapshot, cwd);
        observeNativeTool = journal.observeNativeTool;
        scope.workspace = { id: workspaceId, snapshot, turnId: journal.turnId };
      }
      const workDir = await ensureAgentWorkDir(dataDir, repoRoot);
      const daemon = await (host ??= startHost(workDir).catch((error: unknown) => { host = undefined; throw error; }));
      signal.throwIfAborted();
      const selection = await launchSelection(turn.selection);
      signal.throwIfAborted();
      const tools = engineToolCatalog(Boolean(scope.workspace));
      const previousUsedBrowser = conversationId ? sessions.previousUsedBrowser(conversationId) : false;
      const browserRequested = requestsAinsep(scope.userMessage ?? turn.message ?? turn.prompt, previousUsedBrowser);
      const ainsep = browserRequested ? await discoverAinsep() : undefined;
      const toolScope = createHash('sha256').update(JSON.stringify([scope.cwd, scope.workspace?.snapshot.platform, tools, Boolean(ainsep), launchOptions(scope.preferSubagents, selection.agentId, agyApproved), ...(scope.folders?.length ? [scope.folders] : [])])).digest('hex');
      const session = conversationId ? sessions.begin({ conversationId, key: sessionKey(selection, toolScope),
        previousReplyId: turn.message && replyId ? previousReplyId : undefined }) : undefined;
      binding = session?.binding;
      const runAttempt = (resume: string | null) => {
        const timing: AttemptTiming = { mode: resume ? 'resume' : 'fresh', browserRequested, ainsep, agyApproved, onProgress: turn.onProgress };
        timings.push(timing);
        return attempt({ ...turn, selection }, daemon, timing, resume, observeNativeTool);
      };
      let result = await runAttempt(session?.resumeSessionId ?? null);
      if (result.retry) result = await runAttempt(null);
      if (!result.text) throw new Error('The engine did not return a reply.');
      completedSessionId = result.sessionRef;
      return result.text;
    } finally {
      const workspace = scope.workspace;
      if (workspace?.turnId) {
        try {
          const final = await projects.finishTurn(workspace.id, workspace.turnId, AbortSignal.timeout(5_000));
          if (final && (final.changes.length || final.revision.generation !== startRevision)) workspace.updated = final;
        } catch (error) {
          reporter.record({ error, step: 'Capture final app edits', operation: 'jenzi.chat' });
        }
      }
      if (binding) {
        try { sessions.finish({ binding, replyId, sessionId: completedSessionId, usedBrowser: timings.some(timing => timing.usedBrowser) }); }
        catch (error) { reporter.record({ error, step: 'Save engine session', operation: 'jenzi.chat' }); }
      }
      const sinceRequest = (at?: number) => at === undefined ? null : at - receivedAt;
      console.info('[Jenzi] Turn timing', JSON.stringify({ engine: turn.selection.agentId, completionMs: sinceRequest(Date.now()),
        attempts: timings.map(({ mode, runId, spawnAt, mcpReadyAt, firstTextAt, completionAt }) => ({
          mode, runId, spawnMs: sinceRequest(spawnAt), mcpReadyMs: sinceRequest(mcpReadyAt),
          firstTextMs: sinceRequest(firstTextAt), completionMs: sinceRequest(completionAt),
        })) }));
    }
  }

  return { inventory, run, agySetup, async dispose() {
    try { if (host) await (await host).close({}); }
    finally { await runtime.dispose({}); }
  } };
}
