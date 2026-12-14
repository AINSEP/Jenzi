import { fileURLToPath } from 'node:url';
import { isNonArrayRecord, type Principal } from '@jini-ai/core';
import { mapToolExecutionResult } from '@jini-ai/daemon/byok-meta-tool-result';
import { createNodeDispatcher } from '@jini-ai/http-kit/node-bridge';
import { META_TOOLS } from '@jini-ai/mcp';
import { assertEngineSelectionAdmitted, createChatAttachments, createAgentRuntime, createChatHistory, opencodeProfileAdmitted, type TurnTrace } from '@jenzi/chat/server';
import { runHostedTurn } from '@jenzi/ai-providers/server';
import type { ProviderTurnAdapters } from '@jini-ai/agent-runtime/providers/tool-turn';
import { appFaces, appIdPattern, type WorkspaceSource } from '../../../src/shared/contracts.ts';
import { launchOptions } from '../../../src/shared/engine-policy.ts';
import { guideInstruction, ownerApprovalInstruction } from '../../agent-guidance.ts';
import { ainsepRegistrations, ainsepRun, browserGate, loadAinsepTools } from '../../ainsep-tools.ts';
import { bindCommands } from '../../commands.ts';
import { createAssistantBridge, routeHost } from '../../daemon-http.ts';
import type { PortPlan } from '../../port-plan.ts';
import { BadRequest, object, string, type AgentToolScope, type createProjectTools } from '../../project-tools.ts';
import type { attachInstalledSkills } from '../installed-extension-tools.ts';
import { memoryToolDefinition, versions, type ShellObservability } from '../observability.ts';

export { assertEngineSelectionAdmitted, opencodeProfileAdmitted };
export type ChatScope = AgentToolScope & { trace?: TurnTrace };
export const operator: Principal = { id: 'jenzi-operator', roles: ['owner'] };
const invalidInput = (message: string) => new BadRequest(message);
const connector = (script: URL) => ({ command: process.execPath, args: [fileURLToPath(script)],
  env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {} as Record<string, string> });

type ChatRuntime = ReturnType<typeof createAgentRuntime<WorkspaceSource, ReturnType<typeof ainsepRun>, ChatScope>>;
type ChatHistory = ReturnType<typeof createChatHistory>;
type ChatAttachments = Omit<ReturnType<typeof createChatAttachments>, 'transport'> & {
  handle(incoming: import('node:http').IncomingMessage, out: import('node:http').ServerResponse): Promise<void>;
};

export function bindChat({ dataDir, repoRoot, origin, projects, portPlan, observability, agyConfigHome, providerAdapters, installedSkills, engineCredentials }: {
  dataDir: string; repoRoot: string; origin: string; projects: ReturnType<typeof createProjectTools>;
  portPlan: PortPlan; observability: ShellObservability; agyConfigHome?: string; providerAdapters?: ProviderTurnAdapters;
  installedSkills?: ReturnType<typeof attachInstalledSkills>; engineCredentials?: Partial<Record<'SUBQ_API_KEY', string>>;
}): { agents: ChatRuntime; history: ChatHistory; attachments: ChatAttachments } {
  const { reporter, sqlite, outbound } = observability;
  const history = createChatHistory(dataDir, projects.readApp, { isAppId: value => appIdPattern.test(value), invalidInput, object, string });
  const runtime = createAgentRuntime<WorkspaceSource, ReturnType<typeof ainsepRun>, ChatScope>(dataDir, repoRoot, {
    tracing: sqlite && { ...sqlite.ai, observability: outbound },
    operator, reporter, versions, invalidInput, launchOptions,
    installedSkills: installedSkills && {
      prepare: installedSkills.prepare,
      guidancePrompt(platform, snapshot) {
        // Adding a face keeps the original platform. Select the brief from the saved layout.
        const faces = snapshot && appFaces(snapshot.platform, snapshot.files);
        return installedSkills.guidancePrompt(faces?.web && faces.mobile ? 'linked' : platform);
      },
    },
    guidance: { ownerApprovalInstruction, guideInstruction },
    connectors: { bridge: connector(new URL('../../mcp-observer.mjs', import.meta.url)),
      legacyAgy: connector(new URL('../../ainsep-agy.mjs', import.meta.url)) },
    bridge: scopeOf => createAssistantBridge(portPlan, scopeOf, observability,
      { opencodeAdmitted: opencodeProfileAdmitted({ profile: dataDir }) }),
    browser: { load: loadAinsepTools, openRun: ainsepRun, gateIds: Object.values(browserGate), registrations: ainsepRegistrations },
    tools: { catalogForScope: projects.engineToolCatalog, registrations: projects.registrations, confirmation: projects.confirmation },
    workspace: { root: projects.root, readSource: projects.readSource, beginTurn: projects.beginTurn,
      finishTurn: projects.finishTurn, appEntriesAvailable: projects.appEntriesAvailable },
    runHostedTurn: ({ descriptors, admit, execute, ...turn }) => {
      const caller = { admit, execute };
      const surface = bindCommands<typeof caller>(descriptors, {
        admit: ({ toolId, context }) => context.admit(toolId),
        async dispatch({ toolId, input }, context) {
          const result = await context.execute(toolId, input);
          if (result.status === 'confirmation-denied') {
            return { isError: true, content: [{ type: 'text', text: 'The owner did not confirm this action.' }] };
          }
          const { content, isError } = mapToolExecutionResult({ result, toolId });
          return { isError, content: typeof content === 'string' ? [{ type: 'text', text: content }] : content };
        },
      });
      return runHostedTurn({ ...turn, adapters: providerAdapters, tools: surface.providerTools,
        executeTool: async ({ name, input }) => ({
          ...await surface.executeTool({ name, input, signal: turn.signal }, { context: caller }),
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
  const { transport, ...store } = createChatAttachments(dataDir, invalidInput, routesFor => {
    const dispatcher = createNodeDispatcher({}, { reporter });
    const host = routeHost(() => Number(new URL(origin).port), reporter);
    for (const route of routesFor(host)) dispatcher.server.route(route);
    return (incoming: import('node:http').IncomingMessage, out: import('node:http').ServerResponse) =>
      dispatcher.handle({ incoming, out }, { origin });
  });
  const attachments = { ...store,
    async handle(incoming: import('node:http').IncomingMessage, out: import('node:http').ServerResponse) {
      await (await transport())(incoming, out);
    },
  };
  return { agents: runtime, history, attachments };
}
