import { AsyncLocalStorage } from 'node:async_hooks';
import type { createSkillsService } from '@jenzi/skills';
import { listToolIdsHiddenForScope, type AgentPluginScopeResolver, type ScopeHiddenToolsRequired } from '@jini-ai/agent-plugins/lifecycle/host-tools';
import { bindMcpFederation } from '@jenzi/integrations';
import { createSkillRefresher } from '@jini-ai/agentic/skills/install';
import { registerInstalledSkillTools } from '@jini-ai/agentic/skills/site/tool-registrations';
import { createToolRegistrationScope, createToolRegistry, ToolInputError, type ToolDescriptor, type ToolExecutionContext, type ToolExecutionOptions, type ToolRegistration, type ToolRegistry } from '@jini-ai/core';
import { createToolExecutor } from '@jini-ai/daemon';
import { notConfirmedResult } from '@jini-ai/daemon/surface-exchanges/human-confirm';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { defaultFederationMessages, parseFederatedConnectionId } from '@jini-ai/mcp/federation';
import { createFederatedCallConfirmer } from '@jini-ai/mcp/federation/approvals';
import { askIntegrationOwner, outsideCallCard } from './integration-confirmation.ts';
import { formatRequiredGuides, loadJenziGuidance, requiredGuideReads, type GuidanceSeed } from '../agent-guidance.ts';
import type { AgentToolScope } from '../project-tools.ts';
import { effects } from '../project-tool-catalog.ts';
import { withGuideApproval } from './guide-approval.ts';

type LiveSkillRegistry = ToolRegistry & { refreshInstalledSkills?: () => Promise<boolean> };

// Missing plugin storage must leave chat usable and tell the assistant exactly which guides it lacks.
const missingGuidance = async ({ platform }: { platform?: string }) =>
  formatRequiredGuides({ loaded: [], missing: requiredGuideReads({ platform }) });
const missingPlatform = (platform: string) => missingGuidance({ platform });

/** Tovu apps/website/src/assistant/installed-extension-tools.ts.
 * The daemon keeps its boot registry for shell tools. This registry owns installed skills,
 * pinned agent-plugin guidance and external MCP federation.
 */
export function attachInstalledSkills(service: Awaited<ReturnType<typeof createSkillsService>>, ownerId: string, reporter: ErrorReporter,
  mcp: Pick<Parameters<typeof bindMcpFederation>[0], 'store' | 'testOrigin' | 'isPluginEnabled'> & {
    scopeActivations?: ScopeHiddenToolsRequired['activations'];
  }, guidanceSeed?: GuidanceSeed) {
  const registry: LiveSkillRegistry = createToolRegistry({});
  const pluginScope = createToolRegistrationScope({ registry });
  const approval = new AsyncLocalStorage<{
    onConfirm: AgentToolScope['onConfirm']; runId: string; principalId: string; pluginScope?: string;
  }>();
  const scopeFor: AgentPluginScopeResolver = ({ run, principal }) => {
    const active = approval.getStore();
    if (principal.id !== ownerId || (active && (active.runId !== run.id || active.principalId !== principal.id))) {
      throw new ToolInputError({ message: 'This tool call belongs to another assistant run.' });
    }
    return active?.pluginScope;
  };
  const bindApproval = (registration: ToolRegistration) => {
    const { id } = registration.descriptor;
    const declared = Object.hasOwn(effects, id) ? effects[id as keyof typeof effects] : undefined;
    return withGuideApproval(registration, declared, ownerId, () => approval.getStore()?.onConfirm);
  };
  let guidanceIds = '';
  let snapshot: Awaited<ReturnType<typeof loadJenziGuidance>> | undefined;
  const hiddenFor = (pluginScope: string | undefined, descriptors?: ScopeHiddenToolsRequired['descriptors']) =>
    listToolIdsHiddenForScope({ pluginScope, descriptors, sources: snapshot?.sources,
      workspaceRoot: guidanceSeed?.workspaceLayout.root ?? '',
      activations: guidanceSeed?.lifecycle ?? mcp.scopeActivations ?? {} });
  const guidance = createSkillRefresher({
    load: async () => guidanceSeed ? [await loadJenziGuidance({ seed: guidanceSeed, ownerId, scopeFor })] : [],
    replace: ({ tools: [next] }) => {
      const registrations = (next?.registrations ?? []).map(bindApproval);
      // Bundles are digest-pinned for this boot. Retain the same registration generation
      // while the active IDs are unchanged so another turn cannot revoke ongoing reads.
      const ids = (next?.toolIds ?? []).slice().sort().join(',');
      const changed = ids !== guidanceIds;
      if (changed) pluginScope.replace({ registrations });
      guidanceIds = ids;
      // Keep the cached unscoped guide text while the pinned registration set stays the same.
      if (changed || !snapshot) snapshot = next;
      return changed;
    },
  });
  const refreshGuidance = () => guidance.refreshInstalledSkills({}).catch(error => {
    reporter.record({ error, operation: 'jenzi.chat', step: 'Refresh installed agent plugins' });
  });
  // One chat message needs the guidance for its tools and again for its prompt. Its own object joins the two, so it
  // refreshes once; the next message has a new object and reads the plugin switches again.
  const refreshedFor = new WeakMap<object, Promise<unknown>>();
  function refreshGuidanceFor(message?: object) {
    if (!message) return refreshGuidance();
    let pending = refreshedFor.get(message);
    if (!pending) refreshedFor.set(message, pending = refreshGuidance());
    return pending;
  }
  // Copy Tovu's forwarding view: Jini replaces discovery methods and installs its refresh hook
  // through the guarded view, while execution and run snapshots retain the underlying registry.
  const installedRegistry = {
    get has() { return registry.has; },
    set has(value: ToolRegistry['has']) { registry.has = value; },
    get list() { return registry.list; },
    set list(value: ToolRegistry['list']) { registry.list = value; },
    get refreshInstalledSkills() { return registry.refreshInstalledSkills; },
    set refreshInstalledSkills(value: LiveSkillRegistry['refreshInstalledSkills']) { registry.refreshInstalledSkills = value; },
    register(registration: ToolRegistration) {
      registry.register({ ...registration, policy: {
        authorize: input => input.principal.id === ownerId ? registration.policy.authorize(input) : 'deny',
      } });
    },
  };
  let installed: Promise<void> | undefined;
  async function refresh() {
    if (!installed) {
      installed = registerInstalledSkillTools({ registry: installedRegistry,
        ctx: { ...service.context,
          withExtensionApprovalPolicy: input => bindApproval(service.withExtensionApprovalPolicy(input)),
        } })
        .catch(error => { installed = undefined; throw error; });
      await installed;
    } else {
      await installed;
      await registry.refreshInstalledSkills?.();
    }
  }

  const confirmCall = createFederatedCallConfirmer<ToolExecutionContext & ToolExecutionOptions, undefined>({
    fingerprintDomain: 'jenzi-external-mcp', errorCode: 'EXTERNAL_MCP', messages: defaultFederationMessages, surfaceExchanges: undefined,
    humanConfirm: { async ask({ context, spec }) {
      const answer = await askIntegrationOwner(context, outsideCallCard(spec), ownerId, approval.getStore()?.onConfirm, context);
      return answer.confirmed ? answer : { confirmed: false, result: notConfirmedResult(answer) };
    } },
  });
  const refreshSkills = () => refresh().catch(error => {
    reporter.record({ error, operation: 'jenzi.chat', step: 'Refresh installed skills' });
  });
  const federation = bindMcpFederation({ ...mcp, registry, ownerId, reporter, confirmCall, scopeFor,
    after: Promise.all([refreshSkills(), refreshGuidance()]).then(() => undefined) });
  const inner = createToolExecutor({ registry });

  return {
    federation,
    async structureFor(platform: string, pluginScope?: string) {
      return snapshot ? snapshot.platformPrompt(platform, { pluginScope, hidden: await hiddenFor(pluginScope) }) : missingPlatform(platform);
    },
    /** Every turn carries the common guides. An existing app also gets its platform guides before launch. */
    async guidancePrompt(platform?: string, onLoaded?: (ids: readonly string[]) => void, message?: object, pluginScope?: string) {
      await refreshGuidanceFor(message);
      if (!snapshot) return missingGuidance({ platform });
      const guides = snapshot;
      const hidden = await hiddenFor(pluginScope);
      const required = await guides.requiredGuidance({ platform, onLoaded, pluginScope, hidden });
      if (platform === 'mobile-ui') return required;
      return [guides.prompt(hidden), required, guides.skillMenu(platform, hidden).trim()].filter(Boolean).join(' ');
    },
    async prepare({ onConfirm, message, pluginScope }: Pick<AgentToolScope, 'onConfirm'> & { message?: object; pluginScope?: string } = {}):
      Promise<{ descriptors: ToolDescriptor[]; executor: ReturnType<typeof createToolExecutor> }> {
      await Promise.all([refreshSkills(), refreshGuidanceFor(message)]);
      await federation.awaitFederation({ timeoutMs: 5_000 }).catch(() => undefined);
      // Native and hosted turns each build their own catalog from this descriptor set.
      const all = registry.list({});
      const hidden = await hiddenFor(pluginScope, all);
      const descriptors = all.filter(tool => !hidden.has(tool.id));
      const executor: typeof inner = { ...inner, async execute(args, options) {
        options?.signal?.throwIfAborted();
        const execute = () => approval.run({ onConfirm, pluginScope, runId: args.run.id, principalId: args.principal.id },
          () => inner.execute(args, options));
        if (parseFederatedConnectionId({ toolId: args.toolId })) {
          // The registry scope and hosted gate both recheck current access, including after approval.
          return execute();
        }
        await refresh().catch((error: unknown) => {
          reporter.record({ error, operation: 'jenzi.chat', step: 'Refresh installed skills' });
          throw new ToolInputError({ message: 'Installed skills are unavailable.' }, { cause: error });
        });
        if (!registry.has({ toolId: args.toolId })) throw new ToolInputError({ message: 'This skill is no longer enabled or installed.' });
        return execute();
      } };
      return { descriptors, executor };
    },
  };
}
