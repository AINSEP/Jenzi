import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAgentRuntimeBindings, createNativeAgentRuntime } from '@jini-ai/agent-runtime';
import { redactSecrets, type Principal, type ToolRegistry } from '@jini-ai/core';
import type { ChatMessage } from '@jini-ai/chat/core';
import { createInMemoryEventLog } from '@jini-ai/daemon';
import { createAssistantHost, type AssistantHost, type AssistantHostRequired } from '@jini-ai/daemon/host';
import { createJsonConversationStore } from '@jini-ai/daemon/host/store/json';
import { createNodeCredentialCrypto } from '@jini-ai/daemon/run-credentials';
import { createAtomicWriterPort, createFileLockPort } from '@jini-ai/node-adapters/fs';
import { createProcessControlPort, nodeCommandShell, nodeSpawnPort } from '@jini-ai/node-adapters/process';
import { backupOriginalOnce, withFileLock, writeFileAtomicAsync, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { createDurableJsonFile, createNodeDurableJsonPorts } from '@jini-ai/platform/fs/durable-json';
import { listProcessSnapshots, stopProcesses, waitForProcessExit } from '@jini-ai/platform/process';
import { buildToolCatalogQuery, createMemoryCatalogStoreFactory } from '@jini-ai/registry/tool-catalog-builder';
import { engineNames, type AgentInventory, type EngineId, type EngineSelection } from '../src/shared/contracts.ts';
import { assistantBridge, reporter, versions } from './daemon-http.ts';
import { engineToolCatalog, type AgentToolScope, type createProjectTools } from './project-tools.ts';

export const operator: Principal = { id: 'jenzi-operator', roles: ['owner'] };
const engineIds = Object.keys(engineNames) as EngineId[];
const instructions = [
  'You are the Jenzi assistant. Find tools with the jini MCP search_tools, inspect their schema with describe_tool, and call them with execute_delegated_tool.',
  'Use the tools for project changes. Report what they confirm.',
].join(' ');
const workspaceInstructions = [
  'Use workspace.read to list or read the current project. For a new app, write complete React sources in one workspace.write_files call.',
  'Include src/main.jsx mounting into #root. Use React and relative imports. JSX, TSX, JS, TS, JSON and CSS are supported.',
  'Call workspace.build and workspace.refresh_preview. Fix any errors before reporting success. Preserve unrelated behavior on follow-up edits.',
].join(' ');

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

/** Use the same native-runtime and assistant host composition as Tovu desktop. */
export function createAgentRuntime(dataDir: string, projects: ReturnType<typeof createProjectTools>) {
  const env = { ...process.env };
  delete env.CLAUDECODE;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  const runtime = createNativeAgentRuntime({ env });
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

  function startHost() {
    const workDir = join(dataDir, 'agent');
    const file = createDurableJsonFile({ ...createNodeDurableJsonPorts({}), filePath: join(workDir, 'conversations.json'),
      notices: { prefix: '[Jenzi]', lockTimeout: () => 'Jenzi conversation storage is busy.' } });
    const serveScript = fileURLToPath(new URL('./bin/serve.js', import.meta.resolve('@jini-ai/mcp')));
    const bindings: HostBindings = {
      app: assistantBridge,
      identity: { principal: operator, contextRef: 'jenzi-chat', auditWorkspaceId: 'jenzi' },
      run: {
        workDir, ensureDirectory: async ({ path }) => { await mkdir(path, { recursive: true }); },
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
            permissionMode: 'restricted',
            ...(input.agentId === 'antigravity' ? {} : {
              nativeToolAccess: false,
              nativeCapabilities: { userMcp: false, userSettings: false, web: false },
            }),
            systemPromptOverlay: `${instructions} ${scope?.workspace ? workspaceInstructions : 'Use apps.create to create an empty project when asked.'}`,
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
    return createAssistantHost(bindings).catch((error: unknown) => { host = undefined; throw error; });
  }

  async function inventory(rescan: boolean, signal: AbortSignal): Promise<AgentInventory[]> {
    const detected = await runtime.detectAgents({ agentIds: engineIds }, { force: rescan, signal });
    return detected.flatMap(({ id, available, authStatus, models, ...info }) => !Object.hasOwn(engineNames, id) ? [] : [{
      ...info, id: id as EngineId, name: engineNames[id as EngineId], available, authStatus, models,
      ...(id === 'antigravity' ? { fullCliAccessOnly: false, fullCliAccessNote: undefined } : {}),
    }]);
  }

  async function run({ selection, prompt, scope, signal, onText }: {
    selection: EngineSelection; prompt: string; scope: AgentToolScope; signal: AbortSignal; onText: (delta: string) => void;
  }) {
    const daemon = await (host ??= startHost());
    signal.throwIfAborted();
    const { agentId, model, reasoning } = selection;
    const { runId } = await daemon.startTurn({ agentId, prompt }, { scope, model, reasoning });
    const cancel = () => { void daemon.lifecycle.cancel({ runId }).catch((error: unknown) => {
      reporter.record({ error, step: 'Cancel turn', operation: 'jenzi.chat' });
    }); };
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    let text = '';
    let failure = '';
    let stderr = '';
    try {
      const stream = await daemon.lifecycle.stream({ runId, onEvent: ({ kind, payload }) => {
        if (kind === 'agent' && payload.type === 'text_delta') {
          const delta = payload.delta.slice(0, 64_000 - text.length);
          text += delta;
          if (delta) onText(delta);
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
        if (stream.kind === 'ok') stream.unsubscribe();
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
