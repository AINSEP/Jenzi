import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, realpath } from 'node:fs/promises';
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
import { extractSessionRefFromEndEvent, resolveResumeSessionField, shouldClearSessionOnFailedResume } from '@jini-ai/daemon/session-coordination';
import { createAtomicWriterPort, createFileLockPort } from '@jini-ai/node-adapters/fs';
import { createProcessControlPort, nodeCommandShell, nodeSpawnPort } from '@jini-ai/node-adapters/process';
import { backupOriginalOnce, withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { createDurableJsonFile, createNodeDurableJsonPorts } from '@jini-ai/platform/fs/durable-json';
import { listProcessSnapshots, stopProcesses, waitForProcessExit } from '@jini-ai/platform/process';
import { buildToolCatalogQuery, createMemoryCatalogStoreFactory } from '@jini-ai/registry/tool-catalog-builder';
import { engineNames, type AgentInventory, type EngineId, type EngineSelection } from '../src/shared/contracts.ts';
import { createClaudeSessions } from './claude-sessions.ts';
import { assistantBridge, reporter, versions } from './daemon-http.ts';
import { engineToolCatalog, type AgentToolScope, type createProjectTools } from './project-tools.ts';

export const operator: Principal = { id: 'jenzi-operator', roles: ['owner'] };
const engineIds = Object.keys(engineNames) as EngineId[];
export const claudeAllowedTools = [
  'mcp__jini__search_tools', 'mcp__jini__describe_tool',
  'mcp__jini__execute_readonly_delegated_tool', 'mcp__jini__execute_delegated_tool',
] as const;
const instructions = [
  'You are the Jenzi assistant. Find tools with the jini MCP search_tools and inspect their schema with describe_tool. Call read-only tools with execute_readonly_delegated_tool and write tools with execute_delegated_tool.',
  'Use the tools for project changes. Report what they confirm.',
].join(' ');
const workspaceInstructions = [
  'Read and edit the current project with workspace.read and workspace.write_files. Write complete source files in one batch for a new app.',
  'For an empty workspace, set platform to expo for an Expo or React Native request. For React web, include src/main.jsx mounting into #root.',
  'In Expo, write src/App.tsx with a default component using React Native views and src/hooks.ts for shareable hooks and logic. Jenzi supplies the pinned Expo package and the entry point.',
  'Keep application logic in src/hooks.ts and keep views focused on rendering. Use relative imports for local files. Keep the current platform on follow-up edits.',
  'Call workspace.build and workspace.refresh_preview. Fix any errors before reporting success. Preserve unrelated behavior on follow-up edits.',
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

/** Keep the CLI's instruction discovery outside the repo, regardless of the profile's state path. */
export async function ensureAgentWorkDir(dataDir: string, repoRoot: string) {
  const [repo, home] = await Promise.all([realpath(repoRoot), realpath(homedir())]);
  const profile = createHash('sha256').update(dataDir).digest('hex').slice(0, 24);
  const directory = join(home, `.jenzi-agent-${profile}`);
  const outsideRepo = (target: string) => !pathContains({ root: repo.normalize('NFC'), target: target.normalize('NFC') },
    { separator: sep as '/' | '\\', caseSensitive: false });
  if (!outsideRepo(directory)) throw new Error('Jenzi needs an agent working directory outside its repository.');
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
  if (!outsideRepo(resolved)) throw new Error('Jenzi needs an agent working directory outside its repository.');
  return resolved;
}

/** Use the same native-runtime and assistant host composition as Tovu desktop. */
export function createAgentRuntime(dataDir: string, repoRoot: string, projects: ReturnType<typeof createProjectTools>) {
  const env = { ...process.env };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  const runtime = createNativeAgentRuntime({ env });
  const stateDir = join(dataDir, 'agent');
  const sessions = createClaudeSessions(stateDir);
  const agentRuntime = createAgentRuntimeBindings({ runtime: {
    ...runtime,
    getAgentDef(required) {
      const def = runtime.getAgentDef(required);
      if (def?.id === 'codex') {
        // Jini stages a temporary CODEX_HOME with only its bridge when user MCP is off.
        return { ...def, mcpIsolation: { perRun: 'Jini 0.7.5 isolated CODEX_HOME, Codex 0.172.0 (2026-12-04)' } };
      }
      if (def?.id === 'claude') {
        return { ...def, mcpIsolation: { perRun: 'Claude Code 2.1.337 --strict-mcp-config (2026-12-04)' } };
      }
      if (def?.id !== 'antigravity') return def;
      // The 0.7.5 agy definition uses print mode. Current agy accepts scoped MCP via ACP.
      return { ...def, streamFormat: 'acp-json-rpc', externalMcpInjection: 'acp-merge',
        fullCliAccessOnly: false, needsAgentLogFile: false, eventParser: undefined, stdoutPolicy: undefined,
        argvPromptPosition: undefined, maxPromptArgBytes: undefined, acpMcpEnvFormat: 'array',
        buildArgs: () => ['acp', '--sandbox'] };
    },
  } });
  let host: Promise<Host> | undefined;

  async function startHost(workDir: string) {
    await mkdir(stateDir, { recursive: true });
    const file = createDurableJsonFile({ ...createNodeDurableJsonPorts({}), filePath: join(stateDir, 'conversations.json'),
      notices: { prefix: '[Jenzi]', lockTimeout: () => 'Jenzi conversation storage is busy.' } });
    const serveScript = fileURLToPath(new URL('./bin/serve.js', import.meta.resolve('@jini-ai/mcp')));
    const bindings: HostBindings = {
      app: assistantBridge,
      identity: { principal: operator, contextRef: 'jenzi-chat', auditWorkspaceId: 'jenzi' },
      run: {
        workDir, ensureDirectory: async () => { await ensureAgentWorkDir(dataDir, repoRoot); },
        eventLog: createInMemoryEventLog({}), lifecycleOptions: { maxTerminalRuns: 24, dropEventsOnEviction: true },
        hostEnv: runtime.hostEnv, agentRuntime,
        runtime: {
          spawn: nodeSpawnPort, commandShell: nodeCommandShell({ env: runtime.hostEnv }),
          processes: createProcessControlPort({ functions: { listProcessSnapshots, stopProcesses, waitForProcessExit } }),
          fileLock: createFileLockPort({ withFileLock }),
          writer: createAtomicWriterPort({ writeFileAtomicAsync, writeJsonFileAtomicAsync, backupOriginalOnce }),
        },
        executorOptions: { claudeConfigDirIsolationEnabled: false },
      },
      tools: {
        build: ({ scopeOf }) => projects.registrations(scopeOf, operator.id),
        catalog: ({ registry }) => toolCatalog(registry),
        catalogFor: ({ scope, registry }) => {
          const allowed = new Set<string>(engineToolCatalog(Boolean(scope?.workspace)).map(({ tool }) => tool));
          return toolCatalog({ list: () => registry.list({}).filter(({ id }) => allowed.has(id)) });
        },
        executorOptions: {}, auditListDescription: 'List recorded Jenzi tool gaps.',
      },
      conversations: createJsonConversationStore({ file, now: Date.now, newId: randomUUID }),
      credentials: createNodeCredentialCrypto({}),
      mcp: {
        launch: { command: process.execPath, args: [serveScript],
          env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {} },
        prepare() {},
      },
      turn: {
        snapshotScope: ({ scope }) => scope,
        readSignals: () => undefined,
        plan: ({ input, scope }) => ({
          prompt: input.prompt, cwd: workDir, auditLocation: scope?.workspace?.id ?? 'jenzi',
          allowPersonalMcpSetup: false,
          runOptions: {
            ...resolveResumeSessionField({ storedSessionId: scope?.resumeSessionId ?? null }),
            permissionMode: 'restricted',
            ...(input.agentId === 'claude' ? { allowedTools: claudeAllowedTools } : {}),
            ...(input.agentId === 'antigravity' ? {} : {
              nativeToolAccess: false,
              nativeCapabilities: { userMcp: false, userSettings: false, web: false },
            }),
            systemPromptOverlay: `${instructions} ${scope?.workspace
              ? `The current workspace targets ${scope.workspace.snapshot.platform}. ${workspaceInstructions}`
              : 'Use apps.create to create an empty project when asked. Set platform to expo for an Expo or React Native app, then tell the user to open its workspace to build it.'} ${scope?.replyLength ? replyGuidance[scope.replyLength] : ''}`,
          },
        }),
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
    const detected = await runtime.detectAgents({ agentIds: engineIds }, { force: rescan, signal });
    return detected.flatMap(({ id, available, authStatus, models, ...info }) => !Object.hasOwn(engineNames, id) ? [] : [{
      ...info, id: id as EngineId, name: engineNames[id as EngineId], available, authStatus, models,
      ...(id === 'antigravity' ? { fullCliAccessOnly: false, fullCliAccessNote: undefined } : {}),
    }]);
  }

  async function run({ selection, prompt, message, conversationId, scope, signal, onEvent, attachments }: {
    selection: EngineSelection; prompt: string; message?: string; conversationId?: string; scope: AgentToolScope;
    signal: AbortSignal; onEvent: (event: AgentEvent) => void;
    attachments?: ApprovedAttachments;
  }) {
    const workDir = await ensureAgentWorkDir(dataDir, repoRoot);
    const daemon = await (host ??= startHost(workDir).catch((error: unknown) => { host = undefined; throw error; }));
    signal.throwIfAborted();
    const { agentId, model, reasoning } = selection;
    const sessionKey = agentId === 'claude' && conversationId && message ? conversationId : null;
    const attemptedResumeSessionId = sessionKey ? sessions.get(sessionKey, model ?? '') : null;
    if (conversationId && !attemptedResumeSessionId) sessions.update(conversationId);
    scope.resumeSessionId = attemptedResumeSessionId;
    const runPrompt = selectRunHistoryPrompt({ prompt: message ?? prompt, coldStartContext: prompt,
      resumeSessionId: attemptedResumeSessionId ?? undefined, carriesOwnMemory: true });
    const { runId } = await daemon.startTurn({ agentId, prompt: runPrompt },
      { scope, model, reasoning, conversationId, attachments });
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
    let clearSession = false;
    try {
      const stream = await daemon.lifecycle.stream({ runId, onEvent: (event) => {
        const { kind, payload } = event;
        if (kind === 'end') {
          sessionRef = extractSessionRefFromEndEvent({ event });
          clearSession = shouldClearSessionOnFailedResume({ event, attemptedResumeSessionId });
        }
        if (kind === 'agent' && (payload.type === 'tool_use' || payload.type === 'tool_result')) afterTool = true;
        if (kind === 'agent' && payload.type === 'text_delta' && payload.delta) {
          const delta = joinAssistantDelta(text, payload.delta, afterTool).slice(0, 64_000 - text.length);
          afterTool = false;
          text += delta;
          if (delta) onEvent({ kind: 'text', text: delta });
        } else if (kind === 'agent' && ['tool_use', 'tool_result', 'thinking_delta', 'usage'].includes(payload.type)) {
          const activity = translateRunAgentPayload({ payload });
          if (activity) onEvent(activity);
        }
        if (kind === 'error' && payload.message) failure = payload.message;
        if (kind === 'stderr') stderr = (stderr + payload.chunk).slice(-4000);
      } });
      try {
        const status = await daemon.lifecycle.waitForTerminal({ runId }, { signal });
        if (status.state !== 'succeeded' || !text.trim()) {
          const cliError = stderr.split('\n').reverse().find((line) => /^Error:|Operation not permitted|Not logged in/i.test(line.trim()));
          const detail = redactSecrets({ input: cliError && (!failure || /^Agent exited/.test(failure)) ? cliError : failure || stderr.trim() })
            .replace(/https?:\/\/[^\s"'<>]+/g, '[redacted URL]').trim().slice(0, 700);
          throw new Error(`${engineNames[agentId]}: ${detail || status.detail || `No reply (${status.state}).`}`);
        }
        return text;
      } finally {
        if (signal.aborted) {
          await cancellation;
          await daemon.lifecycle.waitForTerminal({ runId }, { signal: AbortSignal.timeout(5_000) }).catch(() => {});
        }
        if (stream.kind === 'ok') stream.unsubscribe();
        if (sessionKey && (sessionRef || clearSession)) {
          try {
            sessions.update(sessionKey, sessionRef ? { conversationId: sessionKey, model: model ?? '', sessionId: sessionRef } : undefined);
          } catch (error) {
            reporter.record({ error, step: 'Save Claude session', operation: 'jenzi.chat' });
          }
        }
      }
    } finally {
      signal.removeEventListener('abort', cancel);
    }
  }

  return { inventory, run, async dispose() {
    try { if (host) await (await host).close({}); }
    finally { await runtime.dispose({}); }
  } };
}
