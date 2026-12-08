import { fileURLToPath } from 'node:url';
import type { Principal } from '@jini-ai/core';
import { createNodeDispatcher } from '@jini-ai/http-kit/node-bridge';
import { createChatAttachments, createAgentRuntime, createChatHistory } from '@jenzi/chat/server';
import { runHostedTurn } from '@jenzi/ai-providers/turn';
import type { ProviderTurnAdapters } from '@jini-ai/agent-runtime/providers/tool-turn';
import { appIdPattern, type WorkspaceSource } from '../../../src/shared/contracts.ts';
import { launchOptions } from '../../../src/shared/engine-policy.ts';
import { ownerApprovalInstruction, resultLandingInstruction } from '../../agent-guidance.ts';
import { ainsepRegistrations, ainsepRun, browserGate, loadAinsepTools } from '../../ainsep-tools.ts';
import { createAssistantBridge, routeHost } from '../../daemon-http.ts';
import type { PortPlan } from '../../port-plan.ts';
import { BadRequest, object, string, type AgentToolScope, type createProjectTools } from '../../project-tools.ts';
import type { attachInstalledSkills } from '../installed-extension-tools.ts';
import { memoryToolDefinition, versions, type ShellObservability } from '../observability.ts';

export const operator: Principal = { id: 'jenzi-operator', roles: ['owner'] };
const invalidInput = (message: string) => new BadRequest(message);
const connector = (script: URL) => ({ command: process.execPath, args: [fileURLToPath(script)],
  env: process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {} as Record<string, string> });

export function bindChat({ dataDir, repoRoot, origin, projects, portPlan, observability, agyConfigHome, providerAdapters, installedSkills }: {
  dataDir: string; repoRoot: string; origin: string; projects: ReturnType<typeof createProjectTools>;
  portPlan: PortPlan; observability: ShellObservability; agyConfigHome?: string; providerAdapters?: ProviderTurnAdapters;
  installedSkills?: ReturnType<typeof attachInstalledSkills>;
}) {
  const { reporter } = observability;
  const history = createChatHistory(dataDir, projects.readApp, { isAppId: value => appIdPattern.test(value), invalidInput, object, string });
  const runtime = createAgentRuntime<WorkspaceSource, ReturnType<typeof ainsepRun>, AgentToolScope>(dataDir, repoRoot, {
    operator, reporter, versions, invalidInput, launchOptions, installedSkills,
    guidance: { ownerApprovalInstruction, resultLandingInstruction },
    connectors: { bridge: connector(new URL('../../mcp-observer.mjs', import.meta.url)),
      legacyAgy: connector(new URL('../../ainsep-agy.mjs', import.meta.url)) },
    bridge: scopeOf => createAssistantBridge(portPlan, scopeOf, observability),
    browser: { load: loadAinsepTools, openRun: ainsepRun, gateIds: Object.values(browserGate), registrations: ainsepRegistrations },
    tools: { catalogForScope: projects.engineToolCatalog, registrations: projects.registrations, confirmation: projects.confirmation },
    workspace: { root: projects.root, readSource: projects.readSource, beginTurn: projects.beginTurn,
      finishTurn: projects.finishTurn, appEntriesAvailable: projects.appEntriesAvailable },
    runHostedTurn: input => runHostedTurn({ ...input, adapters: providerAdapters,
      // This host-owned tool returns metrics and opaque app IDs, not unrestricted text.
      numericDiagnosticToolIds: [memoryToolDefinition.name] }),
  }, agyConfigHome);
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
