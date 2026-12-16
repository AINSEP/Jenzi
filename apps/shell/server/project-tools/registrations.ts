import { AsyncLocalStorage } from 'node:async_hooks';
import { sanitizeCustomModel } from '@jini-ai/agent-runtime';
import { ToolInputError, ToolInputNormalizationError, type ToolRegistration } from '@jini-ai/core';
import { findCapabilityInputError } from '@jini-ai/core/contracts/capabilities';
import { buildServerLogsRegistrations } from '@jini-ai/diagnostics/server-logs/tool-registrations';
import { FacesManifestError, summaryFaces } from '../../src/shared/contracts.ts';
import { needsApproval } from '../../src/shared/engine-policy.ts';
import { appEntryRegistrations } from '../composition/slices/app-backend.ts';
import { isSkillsTool } from '../composition/slices/skills.ts';
import { designCapabilities } from '../composition/slices/trash.ts';
import { bindMemoryReadTool } from '../composition/observability.ts';
import { observabilityWorkspaceId } from '../composition/observability-routes.ts';
import { packageRequest, packageRefusal, packageRegistry } from '../dependencies.ts';
import { maxAgentBatchFiles } from '../write-batch.ts';
import { whileToolRuns } from '../turn-limit.ts';
import type { createAgentCalls } from './agent.ts';
import { availableIn, catalogEntry, effects, filesInput, isDesignTool, toolIds } from './catalog.ts';
import { BadRequest, deletionPaths, normalizeWriteBatch, object } from './inputs.ts';
import type { AgentToolScope } from './scope.ts';
import type { ProjectToolsRuntime } from './runtime.ts';

export function createRegistrations(runtime: ProjectToolsRuntime, helpers: {
  callFromAgent: ReturnType<typeof createAgentCalls>['callFromAgent'];
  canDeleteSecret: ReturnType<typeof createAgentCalls>['canDeleteSecret'];
}) {
  const { observability, execution, integrations, readMemorySnapshot, fixtureStatus, skillsTools, apps, registry } = runtime;
  const { callFromAgent, canDeleteSecret } = helpers;
  function registrations(scopeOf: (input: { runId: string }) => AgentToolScope | null, principalId: string): ToolRegistration[] {
    // Jini supplies the filter schema, permission check and result. The host binds the actual
    // ToolExecutor scope before Jini sees the source, so counts can't reveal another app.
    const readScope = new AsyncLocalStorage<{ appId?: string }>();
    const [published] = buildServerLogsRegistrations({
      workspaceId: observabilityWorkspaceId,
      authorize: async ({ principalId: requester, workspaceId, permission }) => ({
        allowed: requester === principalId && workspaceId === observabilityWorkspaceId && permission === 'system.read',
        reason: 'Local owner diagnostics are read-only.',
      }),
      serverLogs: { read: () => {
        const scope = readScope.getStore();
        return scope ? observability.source(scope.appId).read() : { capturing: false, entries: [] };
      } },
    });
    const logs: ToolRegistration = {
      ...published!,
      descriptor: { ...published!.descriptor, description: 'Read redacted local incidents or search for an ERR reference. In app chat only the active app is visible. Lobby chat can read the whole installation. Read-only.' },
      policy: { authorize: (input) => scopeOf({ runId: input.run.id }) && input.principal.id === principalId
        ? published!.policy.authorize(input) : 'deny' },
      handler: (input, options) => {
        const scope = scopeOf({ runId: input.run.id });
        if (!scope) throw new ToolInputError({ message: 'No active Jenzi chat.' });
        return whileToolRuns(scope.onToolActivity, async () => readScope.run({ appId: scope.workspace?.id }, () => published!.handler(input, options)));
      },
    };
    const settings = execution.toolRegistrations(async ({ ctx, key, scope: level, value, reason }) => {
      const scope = scopeOf({ runId: ctx.run.id });
      if (!scope?.onConfirm) return false;
      if (level !== (key.startsWith('localCli.') ? 'user' : 'workspace') ||
        typeof value !== 'string' || value.length > 130 ||
        key === 'localCli.model' && value && !sanitizeCustomModel({ id: value })) {
        throw new ToolInputError({ message: 'Choose a valid mode or model at its listed scope.' });
      }
      const previous = await execution.load();
      const runtime = key === 'byok.model' ? previous.byok.providerId : key === 'localCli.model' ? previous.localCli.agentId : null;
      const details = [{ label: 'Setting', value: key }, { label: 'New value', value: value || 'Default' }];
      if (runtime) details.push({ label: 'Runtime', value: runtime });
      if (await scope.onConfirm({ title: 'Change AI agent settings?', description: reason, details }) !== 'confirm') return false;
      ctx.signal.throwIfAborted();
      const current = await execution.load();
      if (key === 'byok.model' && current.byok.providerId !== previous.byok.providerId ||
        key === 'localCli.model' && current.localCli.agentId !== previous.localCli.agentId) {
        throw new ToolInputError({ message: 'The runtime changed while the card was open. Request a fresh confirmation.' });
      }
      return true;
    }).map((registration): ToolRegistration => ({
      ...registration,
      policy: { authorize: (input) => scopeOf({ runId: input.run.id }) && input.principal.id === principalId
        ? registration.policy.authorize(input) : 'deny' },
      async handler(input, options) {
        const scope = scopeOf({ runId: input.run.id });
        if (!scope) throw new ToolInputError({ message: 'No active Jenzi chat.' });
        const result = await whileToolRuns(scope.onToolActivity, async () => registration.handler(input, options));
        if (registration.descriptor.id === 'settings_set_value') scope.onExecutionSettingsChanged?.();
        return result;
      },
    }));
    const integrationTools = (integrations?.registrations(scopeOf) ?? []).map((registration): ToolRegistration => ({
      ...registration,
      policy: { authorize: input => scopeOf({ runId: input.run.id }) && input.principal.id === principalId
        ? registration.policy.authorize(input) : 'deny' },
      handler: (input, options) => {
        const scope = scopeOf({ runId: input.run.id });
        if (!scope) throw new ToolInputError({ message: 'No active Jenzi chat.' });
        return whileToolRuns(scope.onToolActivity, async () => registration.handler(input, options));
      },
    }));
    const entryTools = appEntryRegistrations(runId => {
      const scope = scopeOf({ runId });
      if (!scope?.appEntries || !scope.workspace || !scope.ownerEntries) return;
      return { entries: scope.ownerEntries, onConfirm: scope.onConfirm, onToolActivity: scope.onToolActivity };
    }, principalId);
    const memory = readMemorySnapshot ? [bindMemoryReadTool(readMemorySnapshot, scopeOf, principalId)] : [];
    const storeTools = fixtureStatus ? [fixtureStatus(scopeOf, principalId)] : [];
    return [logs, ...storeTools, ...memory, ...settings, ...integrationTools, ...entryTools, ...toolIds.map(catalogEntry).map<ToolRegistration>(({ tool, capability }) => {
      const scoped = (runId: string) => {
        const scope = scopeOf({ runId });
        return scope && availableIn(tool, Boolean(scope.workspace)) ? scope : null;
      };
      return {
        descriptor: { id: tool, description: capability.description,
          // The handler normalizes legacy path maps, but the model gateway validates before it runs.
          inputSchema: tool === 'workspace.write_files' ? {
            ...capability.inputSchema,
            properties: { ...capability.inputSchema.properties, files: { description: filesInput.description, anyOf: [
              filesInput, { type: 'object', minProperties: 1, maxProperties: maxAgentBatchFiles, additionalProperties: { type: 'string' } },
            ] } },
          } : capability.inputSchema,
          readOnly: capability.risk === 'read', inputExample: capability.inputExample,
          // Ship uses the same window delegate inside its handler, after taking the exact reviewed plan.
          requiresConfirmation: tool !== 'shipping.push' && tool !== 'shipping.publish' &&
            (tool === 'workspace.terminal' || needsApproval(isDesignTool(tool) ? [designCapabilities[tool].risk] : effects[tool])),
          timeoutMs: tool === 'shipping.push' || tool === 'shipping.publish' ? 275_000
            : tool === 'shipping.publish_plan' || tool.startsWith('workspace.') || tool === 'expo.dev_build' || tool === 'expo.dev_build_status'
              ? 150_000 : 30_000 },
        ...(tool === 'workspace.write_files' || tool === 'apps.add_face' ? { normalizeInput: normalizeWriteBatch } : {}),
        policy: { async authorize({ principal, run, input }) {
          const scope = scoped(run.id);
          if (principal.id !== principalId || !scope) return 'deny';
          if (isSkillsTool(tool)) {
            const message = findCapabilityInputError({ capability, input: object(input) });
            if (message) throw new ToolInputNormalizationError({ message });
          }
          if (tool === 'secrets.delete' && !await canDeleteSecret(object(input).id, scope)) return 'deny';
          if (tool === 'workspace.delete_files') deletionPaths(object(input).paths);
          if (tool === 'workspace.add_package') {
            const { name } = packageRequest(object(input));
            packageRegistry(registry);
            const app = scope.workspace && await apps.summary(scope.workspace.id);
            const refusal = app ? packageRefusal(name, { platform: app.platform, faces: summaryFaces(app) }) : 'Open an app before adding a package.';
            if (refusal) throw new ToolInputNormalizationError({ message: refusal });
          }
          return 'allow';
        } },
        handler: async context => {
          const { run, input, signal } = context;
          const scope = scoped(run.id);
          if (!scope) throw new BadRequest('Tool unavailable in this chat.');
          try {
            const app = scope.workspace;
            return await whileToolRuns(scope.onToolActivity, async () => observability.withApp(app && { appId: app.id, revision: app.snapshot.revision.revisionId },
              () => isSkillsTool(tool) ? skillsTools.execute(tool, context) : callFromAgent(tool, object(input), scope, signal)));
          } catch (error) {
            if (error instanceof BadRequest || error instanceof FacesManifestError) throw new ToolInputError({ message: error.message });
            throw error;
          }
        },
      };
    })];
  }

  return registrations;
}
