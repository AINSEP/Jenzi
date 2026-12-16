import { AsyncLocalStorage } from 'node:async_hooks';
import type { createSkillsService } from '@jenzi/skills';
import { bindMcpFederation } from '@jenzi/integrations';
import { createSkillRefresher } from '@jini-ai/agentic/skills/install';
import { registerInstalledSkillTools } from '@jini-ai/agentic/skills/site/tool-registrations';
import { createToolRegistrationScope, createToolRegistry, isReadOnlyTool, ToolInputError, type ToolExecutionContext, type ToolExecutionOptions, type ToolRegistration, type ToolRegistry } from '@jini-ai/core';
import { createToolExecutor } from '@jini-ai/daemon';
import { notConfirmedResult } from '@jini-ai/daemon/surface-exchanges/human-confirm';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { defaultFederationMessages, parseFederatedConnectionId } from '@jini-ai/mcp/federation';
import { createFederatedCallConfirmer } from '@jini-ai/mcp/federation/approvals';
import { askIntegrationOwner } from './integration-confirmation.ts';
import { formatRequiredGuides, loadJenziGuidance, requiredGuideReads, type GuidanceSeed } from '../agent-guidance.ts';
import type { AgentToolScope } from '../project-tools/index.ts';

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
  mcp: Pick<Parameters<typeof bindMcpFederation>[0], 'store' | 'testOrigin'>, guidanceSeed?: GuidanceSeed) {
  const registry: LiveSkillRegistry = createToolRegistry({});
  const pluginScope = createToolRegistrationScope({ registry });
  let guidanceIds = '';
  let guidancePrompt = '';
  let platformPrompt = missingPlatform;
  let skillMenu: (platform?: string) => string = () => '';
  let requiredGuidance: Awaited<ReturnType<typeof loadJenziGuidance>>['requiredGuidance'] = missingGuidance;
  let guidanceBound = false;
  const guidance = createSkillRefresher({
    load: async () => guidanceSeed ? [await loadJenziGuidance({ seed: guidanceSeed, ownerId })] : [],
    replace: ({ tools: [snapshot] }) => {
      const registrations = snapshot?.registrations ?? [];
      if (registrations.some(({ descriptor }) => !isReadOnlyTool({ descriptor }))) throw new Error('Pinned guidance must be read-only.');
      // Bundles are digest-pinned for this boot. Retain the same registration generation
      // while the active IDs are unchanged so another turn cannot revoke ongoing reads.
      const ids = (snapshot?.toolIds ?? []).slice().sort().join(',');
      const changed = ids !== guidanceIds;
      if (changed) pluginScope.replace({ registrations });
      guidanceIds = ids;
      guidancePrompt = snapshot?.prompt ?? '';
      platformPrompt = snapshot?.platformPrompt ?? missingPlatform;
      skillMenu = snapshot?.skillMenu ?? (() => '');
      // Each refresh builds a new snapshot. While the pinned ids are unchanged keep the first one, so its cached guide text
      // survives and the guides are not re-read on every turn.
      if (changed || !guidanceBound) requiredGuidance = snapshot?.requiredGuidance ?? missingGuidance;
      guidanceBound = true;
      return changed;
    },
  });
  const refreshGuidance = () => guidance.refreshInstalledSkills({}).catch(error => {
    reporter.record({ error, operation: 'jenzi.chat', step: 'Refresh installed agent plugins' });
  });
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
      if (!isReadOnlyTool({ descriptor: registration.descriptor })) throw new Error('Installed skill guidance must be read-only.');
      registry.register({ ...registration, policy: {
        authorize: ({ principal }) => principal.id === ownerId ? 'allow' : 'deny',
      } });
    },
  };
  let installed: Promise<void> | undefined;
  async function refresh() {
    if (!installed) {
      installed = registerInstalledSkillTools({ registry: installedRegistry,
        ctx: { ...service.context, withExtensionApprovalPolicy: service.withExtensionApprovalPolicy } })
        .catch(error => { installed = undefined; throw error; });
      await installed;
    } else {
      await installed;
      await registry.refreshInstalledSkills?.();
    }
  }

  const approval = new AsyncLocalStorage<{ onConfirm: AgentToolScope['onConfirm'] }>();
  const confirmCall = createFederatedCallConfirmer<ToolExecutionContext & ToolExecutionOptions, undefined>({
    fingerprintDomain: 'jenzi-external-mcp', errorCode: 'EXTERNAL_MCP', messages: defaultFederationMessages, surfaceExchanges: undefined,
    humanConfirm: { async ask({ context, spec }) {
      const answer = await askIntegrationOwner(context, { title: spec.title, description: spec.description + ' ' + spec.warning,
        details: spec.details.map(({ label, value }) => ({ label, value })),
      }, ownerId, approval.getStore()?.onConfirm, context);
      return answer.confirmed ? answer : { confirmed: false, result: notConfirmedResult(answer) };
    } },
  });
  let mcpCatalog: ReturnType<ToolRegistry['list']> | undefined;
  const mcpDescriptors = () => registry.list({}).filter(tool => tool.metadata?.mcpSource !== undefined);
  const refreshSkills = () => refresh().catch(error => {
    reporter.record({ error, operation: 'jenzi.chat', step: 'Refresh installed skills' });
  });
  const federation = bindMcpFederation({ ...mcp, registry, ownerId, reporter, confirmCall,
    after: Promise.all([refreshSkills(), refreshGuidance()]).then(() => undefined), onAdmitted: () => { mcpCatalog = mcpDescriptors(); } });
  const inner = createToolExecutor({ registry });

  return {
    federation,
    structureFor: (platform: string) => platformPrompt(platform),
    /** Every turn carries the common guides. An existing app also gets its platform guides before launch. */
    async guidancePrompt(platform?: string, onLoaded?: (ids: readonly string[]) => void) {
      await refreshGuidance();
      const required = await requiredGuidance({ platform, onLoaded });
      if (platform === 'mobile-ui') return required;
      // The required guides carry the structure text; the Expo skill menu still tells the model which others exist.
      return [guidancePrompt, required, skillMenu(platform).trim()].filter(Boolean).join(' ');
    },
    async prepare({ onConfirm }: Pick<AgentToolScope, 'onConfirm'> = {}) {
      await Promise.all([refreshSkills(), refreshGuidance()]);
      const { settled } = await federation.awaitFederation({ timeoutMs: 5_000 }).catch(() => ({ settled: false }));
      const localExtensions = registry.list({}).filter(tool => !tool.metadata?.mcpSource);
      // Tovu's BYOK catalog is refreshed after admission. Jenzi takes a fresh run-local view,
      // filtering revoked scopes even when a reload admitted no new tools.
      const admitted = settled ? (mcpCatalog ??= mcpDescriptors()).filter(tool => registry.has({ toolId: tool.id })) : [];
      const executor: typeof inner = { ...inner, async execute(args, options) {
        options?.signal?.throwIfAborted();
        if (parseFederatedConnectionId({ toolId: args.toolId })) {
          // The registry scope and hosted gate both recheck current access, including after approval.
          return approval.run({ onConfirm }, () => inner.execute(args, options));
        }
        await refresh().catch(() => { throw new ToolInputError({ message: 'Installed skills are unavailable.' }); });
        if (!registry.has({ toolId: args.toolId })) throw new ToolInputError({ message: 'This skill is no longer enabled or installed.' });
        return inner.execute(args, options);
      } };
      return { descriptors: [...localExtensions, ...admitted], executor, admits: (toolId: string) => registry.has({ toolId }) };
    },
  };
}
