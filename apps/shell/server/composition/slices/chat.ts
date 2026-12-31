import { randomUUID } from 'node:crypto';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createUnpdfDocumentTextExtractor } from '@jini-ai/cms/media/plugins/document-text/unpdf';
import type { JobRunSignal, ObservabilitySignalSink } from '@jini-ai/core/contracts/observability-module';
import { isNonArrayRecord, type Principal } from '@jini-ai/core';
import { AGENT_BEHAVIOR_SWITCHES, type AgentBehaviorSettings } from '@jini-ai/core/settings';
import { mapToolExecutionResult } from '@jini-ai/daemon/byok-meta-tool-result';
import { createNodeDispatcher } from '@jini-ai/http-kit/node-bridge';
import { META_TOOLS } from '@jini-ai/mcp';
import { createChatAttachments, createAgentRuntime, createChatHistory, isOpenCodeEvalProfile, type TurnTrace } from '@jenzi/chat/server';
import { runHostedTurn } from '@jenzi/ai-providers/server';
import type { ExecutionSettings } from './execution.ts';
import type { ProviderTurnAdapters } from '@jini-ai/agent-runtime/providers/tool-turn';
import { appFaces, appIdPattern, type WorkspaceSource } from '../../../src/shared/contracts.ts';
import { launchOptions } from '../../../src/shared/engine-policy.ts';
import { guideInstruction, ownerApprovalInstruction } from '../../agent-guidance.ts';
import { ainsepRegistrations, ainsepRun, loadAinsepTools, routeBrowserCall } from '../../ainsep-tools.ts';
import { bindCommands } from '../../commands.ts';
import { withoutReplySecrets } from '../reply-secrets.ts';
import { createAssistantBridge, routeHost } from '../../daemon-http.ts';
import type { PortPlan } from '../../port-plan.ts';
import { BadRequest, object, string, type AgentToolScope, type createProjectTools } from '../../project-tools.ts';
import type { attachInstalledSkills } from '../installed-extension-tools.ts';
import { agentPermissionApprovals } from '../agent-permission-approvals.ts';
import { memoryToolDefinition, versions, type ShellObservability } from '../observability.ts';

export { isOpenCodeEvalProfile };
export { agentPermissions, historyOmittedCode } from '@jenzi/chat';
export { engineUnsupportedReason, resolveLocalAgentId } from '@jenzi/chat/server';
export { getAgentDef } from '@jini-ai/agent-runtime';
export type ChatScope = AgentToolScope & { trace?: TurnTrace; readOnlyLobby?: boolean; ownerStopped?: () => boolean };
export const operator: Principal = { id: 'jenzi-operator', roles: ['owner'] };
const invalidInput = (message: string) => new BadRequest(message);
const connector = (script: URL) => ({ command: process.execPath, args: [fileURLToPath(script)],
  env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {} as Record<string, string> });

type ChatRuntime = ReturnType<typeof createAgentRuntime<WorkspaceSource, ReturnType<typeof ainsepRun>, ChatScope>>;
type HistoryStore = Awaited<ReturnType<typeof createChatHistory>>;
type ChatHistory = Omit<HistoryStore, 'dispatch' | 'close'> & {
  startCompaction(signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
  dispatch(tool: string, input: Record<string, unknown>): Promise<
    Awaited<ReturnType<HistoryStore['dispatch']>> | Awaited<ReturnType<ExecutionSettings['chatBehavior']['get']>>>;
};
type ChatAttachments = Omit<ReturnType<typeof createChatAttachments>, 'transport'> & {
  handle(incoming: import('node:http').IncomingMessage, out: import('node:http').ServerResponse): Promise<void>;
};

// jini-first: glue — start Jini's one-shot compaction when the Jenzi listener is ready and drain it before closing SQLite.
function bindHistoryCompaction(history: HistoryStore, chatBehavior: ExecutionSettings['chatBehavior'],
  reporter: ShellObservability['reporter'], signals?: ObservabilitySignalSink) {
  let compaction: Promise<void> | undefined;
  return {
    startCompaction(signal: AbortSignal) {
      return compaction ??= nextTurn().then(async () => {
        if (signal.aborted) return;
        const { historyCompaction } = await chatBehavior.get();
        if (signal.aborted) return;
        const startedAt = Date.now();
        const job = { kind: 'job_run', jobId: randomUUID(), name: 'Chat history compaction',
          queue: null, attempt: 1, maxAttempts: 1, enqueuedAt: null, startedAt } as const;
        signals?.record({ ...job, state: 'running', at: startedAt, endedAt: null, errorCode: null });
        let state: JobRunSignal['state'] = 'succeeded';
        try {
          await history.compressFinishedFrames(signal);
          if (historyCompaction && !signal.aborted) await history.compactHistory(signal);
        } catch (error) {
          state = 'failed';
          throw error;
        } finally {
          const endedAt = Date.now();
          signals?.record({ ...job, state: signal.aborted ? 'canceled' : state, at: endedAt, endedAt, errorCode: null });
        }
      }).catch(error => { reporter.record({ error, step: 'Compact chat history', operation: 'jenzi.chat' }); });
    },
    async close() {
      try { await compaction; }
      finally { history.close(); }
    },
  };
}

// Jini's defaults for the switches Jenzi does not offer.
const agentBehaviorDefaults = Object.fromEntries(
  AGENT_BEHAVIOR_SWITCHES.map(({ key, defaultValue }) => [key, defaultValue])) as AgentBehaviorSettings;

export async function bindChat({ dataDir, repoRoot, origin, projects, portPlan, observability, agyConfigHome, providerAdapters, installedSkills, engineCredentials, toolCallJsonMaxBytes, chatBehavior }: {
  dataDir: string; repoRoot: string; origin: string; projects: ReturnType<typeof createProjectTools>;
  toolCallJsonMaxBytes: number;
  chatBehavior: ExecutionSettings['chatBehavior'];
  portPlan: PortPlan; observability: ShellObservability; agyConfigHome?: string; providerAdapters?: ProviderTurnAdapters;
  installedSkills?: ReturnType<typeof attachInstalledSkills>; engineCredentials?: Partial<Record<'SUBQ_API_KEY', string>>;
}): Promise<{ agents: ChatRuntime; history: ChatHistory; attachments: ChatAttachments }> {
  const { reporter, sqlite, outbound } = observability;
  const runtime = createAgentRuntime<WorkspaceSource, ReturnType<typeof ainsepRun>, ChatScope>(dataDir, repoRoot, {
    tracing: sqlite && { ...sqlite.ai, observability: outbound },
    operator, reporter, versions, invalidInput,
    onAgentChildCrash: ({ agentId, signal }) => observability.recordCrash({
      role: 'cli-child', reason: signal, exitCode: null, lastOperation: 'agent.' + agentId,
    }),
    approvals: scopeOf => agentPermissionApprovals(operator, scopeOf),
    readAlwaysOn: async () => (await chatBehavior.get()).alwaysOn,
    readAgentBehavior: async () => ({ ...agentBehaviorDefaults,
      allowDeleteWithoutApproval: (await chatBehavior.get()).allowDeleteWithoutApproval }),
    launchOptions,
    installedSkills: installedSkills ? {
      prepare: installedSkills.prepare,
      guidancePrompt(platform, snapshot, onLoaded, turn) {
        // Adding a face keeps the original platform. Select the brief from the saved layout.
        const faces = snapshot && appFaces(snapshot.platform, snapshot.files);
        if (turn?.repair) return faces?.mobile ? installedSkills.guidancePrompt('mobile-ui', onLoaded, turn.message, turn.pluginScope) : Promise.resolve('');
        // apps.add_face takes real screens on its first call. Supply the UI guidance before the
        // model writes those files, even when the saved app still only has a web face.
        const phone = faces?.mobile || /\b(?:mobile|phone|android|ios|iphone|expo|react native)\b/i.test(turn?.userMessage ?? '');
        return installedSkills.guidancePrompt(phone ? (faces?.web ? 'linked' : 'expo') : platform, onLoaded, turn?.message, turn?.pluginScope);
      },
    } : undefined,
    guidance: { ownerApprovalInstruction, guideInstruction },
    connectors: { bridge: connector(new URL('../../mcp-observer.mjs', import.meta.url)),
      legacyAgy: connector(new URL('../../ainsep-agy.mjs', import.meta.url)) },
    bridge: scopeOf => createAssistantBridge(portPlan, scopeOf, observability,
      { toolCallJsonMaxBytes, knownTools: new Set(projects.engineToolCatalog(false).map(entry => entry.tool)) }),
    browser: { load: loadAinsepTools, openRun: ainsepRun, registrations: ainsepRegistrations, route: routeBrowserCall },
    tools: {
      catalogForScope: projects.engineToolCatalog,
      registrations: projects.registrations,
      confirmation: projects.confirmation,
    },
    workspace: { root: projects.root, readSource: projects.readSource, beginTurn: projects.beginTurn,
      finishTurn: projects.finishTurn, appEntriesAvailable: projects.appEntriesAvailable },
    runHostedTurn: async ({ descriptors, execute, ...turn }) => {
      const caller = { execute, requireReadOnly: false };
      const bindSurface = (tools: Awaited<ReturnType<typeof descriptors>>) => bindCommands<typeof caller>(tools, {
        async dispatch({ toolId, input }, context) {
          const result = await context.execute(toolId, input, context.requireReadOnly);
          if (result.status === 'confirmation-denied') {
            return { isError: true, content: [{ type: 'text', text: 'The owner did not confirm this action.' }] };
          }
          const { content, isError } = mapToolExecutionResult({ result, toolId });
          return { isError, content: typeof content === 'string' ? [{ type: 'text', text: content }] : content };
        },
      });
      return runHostedTurn({ ...turn, adapters: providerAdapters, tools: bindSurface(await descriptors()).providerTools,
        executeTool: async ({ name, input }) => ({
          ...await bindSurface(await descriptors()).executeTool({ name, input, signal: turn.signal }, { context: { ...caller, requireReadOnly: name === META_TOOLS.executeReadonly } }),
          publicContract: name === META_TOOLS.search || name === META_TOOLS.describe,
        }),
        // The trusted memory read returns metrics/opaque IDs, not unrestricted text.
        preserveNumericDiagnostic: ({ name, input: value }) => {
          const input = { value };
          return (name === META_TOOLS.executeReadonly || name === META_TOOLS.execute)
            && isNonArrayRecord(input) && input.value.toolId === memoryToolDefinition.name;
        },
      });
    },
  }, agyConfigHome, engineCredentials);
  const pdf = createUnpdfDocumentTextExtractor({});
  const { transport, ...store } = createChatAttachments(dataDir, invalidInput, routesFor => {
    const dispatcher = createNodeDispatcher({}, { reporter });
    const host = routeHost(() => Number(new URL(origin).port), reporter);
    for (const route of routesFor(host)) dispatcher.server.route(route);
    return (incoming: import('node:http').IncomingMessage, out: import('node:http').ServerResponse) =>
      dispatcher.handle({ incoming, out }, { origin });
  }, (bytes, maxCharacters, signal) => pdf.extract({ bytes, limits: { maxCharacters, maxPages: Number.MAX_SAFE_INTEGER } }, { signal }), reporter);
  const attachments = { ...store,
    async handle(incoming: import('node:http').IncomingMessage, out: import('node:http').ServerResponse) {
      await (await transport())(incoming, out);
    },
  };
  const history = await createChatHistory(dataDir, projects.readApp, { observability: outbound, isAppId: value => appIdPattern.test(value), invalidInput, object, string,
    workspace: { root: projects.root, readSource: projects.readSource }, cleanReply: withoutReplySecrets,
    onDeleted: runtime.forgetConversation });
  return { agents: runtime, attachments, history: { ...history, ...bindHistoryCompaction(history, chatBehavior, reporter, observability.traceSignals), async dispatch(tool, input) {
    if (tool === 'chat.behavior.get') return chatBehavior.get();
    if (tool === 'chat.behavior.set') {
      const { key, value } = input;
      if (!chatBehavior.isKey(key) || typeof value !== 'boolean') {
        throw invalidInput('Choose a chat behavior setting and a boolean value.');
      }
      return chatBehavior.set(key, value);
    }
    return history.dispatch(tool, input);
  } } };
}
