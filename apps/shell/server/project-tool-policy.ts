import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { ToolInputError, ToolInputNormalizationError, type ToolRegistration } from '@jini-ai/core';
import { findCapabilityInputError } from '@jini-ai/core/contracts/capabilities';
import { buildObservabilityRegistrations } from '@jini-ai/observability/tool-registrations';
import { buildServerLogsRegistrations } from '@jini-ai/diagnostics/server-logs/tool-registrations';
import { DEFAULT_CONFIRMATION_TTL_MS, type ConfirmationSurfaceSpec } from '@jini-ai/ui/mcp-ui/surfaces';
import { FacesManifestError, isBinaryAssetPath, summaryFaces } from '../src/shared/contracts.ts';
import type { OpenBoard } from '../src/shared/design.ts';
import { needsApproval } from '../src/shared/engine-policy.ts';
import type { bindAppMediaTools } from './app-media-tools.ts';
import { describePluginRefusal } from './composition/add-ons.ts';
import { bindMemoryReadTool, type ReadMemorySnapshot, type ShellObservability } from './composition/observability.ts';
import { observabilityWorkspaceId } from './composition/observability-routes.ts';
import { appEntryRegistrations, type bindAppBackend } from './composition/slices/app-backend.ts';
import type { bindAppDirectory } from './composition/slices/apps.ts';
import type { bindAgentPlugins } from './composition/slices/agent-plugins.ts';
import type { ExecutionSettings } from './composition/slices/execution.ts';
import { buildName, buildTarget, buildTargetChoices, platformNames, type bindExpoBuild } from './composition/slices/expo-build.ts';
import type { bindIntegrations } from './composition/slices/integrations.ts';
import type { bindPlugins } from './composition/slices/plugins.ts';
import { ExpoSetupRequired, type bindExpoPreview } from './composition/slices/preview.ts';
import type { bindSecrets } from './composition/slices/secrets.ts';
import { isSkillsTool, type SkillsManagementTools } from './composition/slices/skills.ts';
import type { bindStorePublishing } from './composition/slices/store-publishing.ts';
import { designCapabilities, type DesignTools, type bindTrash } from './composition/slices/trash.ts';
import { delegatedFailure, incidentFilters, incidentTool } from './delegated-diagnostics.ts';
import { dependencyPins, packageEditRefusal, packageRefusal, packageRequest, packageRequests, packageRegistry } from './dependencies.ts';
import { agentCatalogEntry, BadRequest, catalogEntry, effects, isDesignTool, isLocalModelSelection,
  object, string, toolIds, type ProjectTool } from './project-tool-catalog.ts';
import type { AgentToolScope } from './project-tools.ts';
import { isSourcePath } from './projects.ts';
import { approvalReport, reviewTool } from './tool-approval.ts';
import { whileToolRuns } from './turn-limit.ts';

export type Confirmation = Pick<ConfirmationSurfaceSpec, 'title' | 'description' | 'details' | 'detailDisclosure' | 'danger'> & {
  binding?: Readonly<Record<string, string | number>>; toolSignal?: AbortSignal };

function toolFailure(tool: string, error: unknown, reporter?: ShellObservability['reporter']) {
  if (error instanceof BadRequest || error instanceof FacesManifestError || error instanceof ExpoSetupRequired) {
    return new ToolInputError({ message: error.message });
  }
  const refusal = describePluginRefusal(error);
  if (refusal && ['not-found', 'invalid-input', 'AGENT_PLUGIN_NOT_INSTALLED', 'AGENT_PLUGIN_INVALID_MANIFEST'].includes(refusal.code)) {
    return new ToolInputError({ message: refusal.error });
  }
  return reporter ? delegatedFailure(tool, error, reporter) : error;
}

export function deletionPaths(value: unknown) {
  if (!Array.isArray(value) || !value.length
    || value.some(path => typeof path !== 'string' || (!isSourcePath(path) && !isBinaryAssetPath(path))) || new Set(value).size !== value.length) {
    throw new ToolInputNormalizationError({ message: 'Provide distinct editable source paths in the current app.' });
  }
  return value as string[];
}

type PackageChange = 'workspace.add_package' | 'workspace.update_package' | 'workspace.remove_package';
const isPackageChange = (tool: string): tool is PackageChange =>
  tool === 'workspace.add_package' || tool === 'workspace.update_package' || tool === 'workspace.remove_package';

type ProjectToolPolicyContext = {
  apps: Pick<ReturnType<typeof bindAppDirectory>, 'summary' | 'location'>;
  appBackend: Pick<ReturnType<typeof bindAppBackend>, 'ownerEntries'>;
  secrets: Pick<ReturnType<typeof bindSecrets>, 'findForRemoval'>;
  design: Pick<DesignTools, 'dispatch'>;
  trash: Pick<ReturnType<typeof bindTrash>, 'describe'>;
  appMedia: Pick<ReturnType<typeof bindAppMediaTools>, 'removalCard'>;
  expo: Pick<ReturnType<typeof bindExpoPreview>, 'sharedPackages'>;
  expoBuild: Pick<ReturnType<typeof bindExpoBuild>, 'usage'>;
  plugins: Pick<Awaited<ReturnType<typeof bindPlugins>>, 'removeConfirmation'>;
  agentPlugins: Pick<Awaited<ReturnType<typeof bindAgentPlugins>>, 'uninstallConfirmation'>;
  skillsTools: SkillsManagementTools;
  execution: ExecutionSettings;
  integrations: ReturnType<typeof bindIntegrations> | undefined;
  observability: ShellObservability;
  registry: string | undefined;
  readMemorySnapshot: ReadMemorySnapshot | undefined;
  fixtureStatus: ReturnType<typeof bindStorePublishing>['registration'] | undefined;
  deletionFacts: ReturnType<typeof import('./projects.ts').createProjects>['deletionFacts'];
  callFromAgent: (tool: ProjectTool, args: Record<string, unknown>, scope: AgentToolScope, signal: AbortSignal, danger?: string) => Promise<unknown>;
};

const isDesignRemoval = (tool: string) => tool === 'design.board.remove' || tool === 'design.screen.remove';

export function bindProjectToolPolicy({ apps, appBackend, secrets, design, trash, appMedia, expo, expoBuild, plugins, agentPlugins, skillsTools, execution,
  integrations, observability, registry, readMemorySnapshot, fixtureStatus, deletionFacts, callFromAgent }: ProjectToolPolicyContext) {
  const undoOffers = new Map<string, { id: string; turnId: string; paths: string[]; expiresAt: number }>();

  function offerUndo(id: string, turnId: string, paths: string[]) {
    const now = Date.now();
    for (const [token, offer] of undoOffers) if (offer.expiresAt <= now) undoOffers.delete(token);
    const token = randomBytes(32).toString('base64url');
    undoOffers.set(token, { id, turnId, paths, expiresAt: now + DEFAULT_CONFIRMATION_TTL_MS });
    return token;
  }

  function takeUndoOffer(token: string, id: string, turnId: string) {
    const offer = undoOffers.get(token);
    if (offer && offer.id === id && offer.turnId === turnId) {
      // Claim the answer before any async work, including the file conflict check.
      undoOffers.delete(token);
      if (offer.expiresAt > Date.now()) return offer;
    }
    throw new ToolInputError({ message: 'This Undo confirmation is no longer active. It was cancelled, already answered, or expired. Review the changes again.' });
  }

  async function canDeleteSecret(id: unknown) {
    return Boolean(await secrets.findForRemoval(id));
  }

  async function authorizePackages(tool: PackageChange,
    input: unknown, scope: AgentToolScope) {
    const requests = tool === 'workspace.add_package' ? packageRequests(object(input)) : [packageRequest(object(input))];
    packageRegistry(registry);
    const app = scope.workspace && await apps.summary(scope.workspace.id);
    if (!app) throw new ToolInputNormalizationError({ message: 'Open an app before changing its packages.' });
    const faces = summaryFaces(app);
    for (const { name } of requests) {
      const refusal = packageRefusal(name, { platform: app.platform, faces });
      if (refusal) throw new ToolInputNormalizationError({ message: refusal });
    }
    if (tool !== 'workspace.add_package') {
      const shared = faces.mobile ? await expo.sharedPackages([]) : undefined;
      const pins = await dependencyPins(join(apps.location(app.id), 'deps'));
      const refusal = packageEditRefusal(requests[0].name, pins, shared);
      if (refusal) throw new ToolInputNormalizationError({ message: refusal });
    }
  }

  function deletionDanger(workspace: AgentToolScope['workspace'], paths: string[]) {
    if (!workspace) throw new ToolInputError({ message: 'Open the app before deleting its files.' });
    if (paths.some(path => !Object.hasOwn(workspace.snapshot.files, path) && !Object.hasOwn(workspace.snapshot.assets ?? {}, path))) {
      throw new ToolInputError({ message: 'Every file to delete must exist in the current app’s editable source.' });
    }
    const { undoAvailable, createdThisTurn } = deletionFacts(workspace.id, workspace.turnId, paths);
    const risks: string[] = [];
    if (!undoAvailable || paths.some(path => Object.hasOwn(workspace.snapshot.assets ?? {}, path))) risks.push('these files may not be recoverable with Undo and will not go to Trash');
    if (paths.some(path => /(?:^|\/)(?:app\.json|package\.json|(?:[\w.-]+[.-])?lock(?:\.[\w-]+)?|(?:[\w.-]+\.)?config(?:\.[\w-]+)?|tsconfig(?:\.[\w-]+)?\.json)$/i.test(path))) {
      risks.push('the batch contains config, package, or lock files');
    }
    if (!createdThisTurn) risks.push('the batch includes files the assistant did not create this turn');
    if (paths.length > 10) risks.push('the batch contains more than 10 files');
    return risks.length ? 'Danger: ' + risks.join('. ') + '.' : undefined;
  }

  async function confirmation(tool: string, args: unknown, signal: AbortSignal, danger?: string, appId?: string): Promise<Confirmation | undefined> {
    if (tool === 'app_media.delete') return appMedia.removalCard(object(args), appId);
    if (isSkillsTool(tool)) return skillsTools.confirmation(tool, object(args));
    if (tool === 'plugins.remove') return plugins.removeConfirmation(object(args).id);
    if (tool === 'agent_plugins.uninstall') return agentPlugins.uninstallConfirmation(object(args).id);
    if (tool === 'apps.delete' || tool === 'apps.trash') return removalConfirmation('apps.trash', args);
    if (tool === 'secrets.delete') return removalConfirmation(tool, args);
    return workspaceConfirmation(tool, args, signal, danger);
  }

  async function removalConfirmation(tool: 'secrets.delete' | 'apps.trash', args: unknown): Promise<Confirmation | undefined> {
    if (tool === 'secrets.delete') {
      const row = await secrets.findForRemoval(object(args).id);
      if (!row) return;
      const app = row.appId ? await apps.summary(row.appId).catch(() => undefined) : undefined;
      if (row.appId && !app) return;
      const label = app ? `${app.name} · ${app.id.slice(0, 8)}` : 'Jenzi (all projects)';
      return { title: `Delete ${row.name} from ${label}?`, description: 'The saved credential will be removed. Its value is not shown.', danger: true,
        details: [{ label: 'Secret', value: row.name }, { label: 'Used by', value: app?.name ?? 'All Jenzi projects' }] };
    }
    const app = await apps.summary(string(object(args).id, 36)).catch(() => undefined);
    if (!app) return;
    return { title: `Move ${app.name} · ${app.id.slice(0, 8)} to Trash?`, description: 'Trash keeps the app. You can restore it from Trash.',
      details: [{ label: 'App', value: app.name }] };
  }

  /** A design removal moves to Trash. The card names what the assistant is about to put there. */
  async function designRemovalConfirmation(tool: string, appId: string, args: unknown, signal: AbortSignal): Promise<Confirmation | undefined> {
    const { boardId, screenId } = object(args);
    const board = await design.dispatch('design.board.open', appId, { boardId }, signal) as OpenBoard;
    const screen = tool === 'design.screen.remove' ? board.screens.find(row => row.id === screenId) : undefined;
    if (tool === 'design.screen.remove' && !screen) return;
    const what = screen ? 'screen' : 'board';
    return { title: `Move the Design ${what} to Trash?`, description: `Trash keeps the ${what}. You can restore it from Trash.`,
      details: [{ label: 'Board', value: board.title }, ...(screen ? [{ label: 'Screen', value: screen.title }] : [])] };
  }

  async function workspaceConfirmation(tool: string, args: unknown, signal: AbortSignal, danger?: string): Promise<Confirmation | undefined> {
    if (tool === 'trash.purge') return { title: 'Delete these items permanently?', danger: true,
      description: 'The selected items cannot be restored after this action.', details: await trash.describe(object(args).ids, signal) };
    if (tool === 'expo.dev_build') {
      const target = buildTarget(object(args));
      if (!target) throw new ToolInputError({ message: buildTargetChoices });
      return { title: 'Start an Expo cloud build?',
        description: 'Expo builds this app’s mobile face in the cloud with your Expo access token. It uses your Expo build quota, and Expo may charge for it. Nothing is published to a store.',
        details: [{ label: 'Platform', value: platformNames[target.platform] }, { label: 'Build', value: buildName(target) },
          { label: 'Builds used this month', value: `${await expoBuild.usage()} in this Jenzi profile (UTC), excluding other devices and tools` },
          { label: 'Account', value: 'Your Expo account, token from Secrets' }] };
    }
    if (tool !== 'workspace.delete_files') return;
    return { title: 'Delete these source files?', description: 'Jenzi checks the build before saving this deletion.', danger: true,
      details: [
        ...(danger ? [{ label: 'Risk', value: danger }] : []),
        ...deletionPaths(object(args).paths).map(path => ({ label: 'File', value: path })),
      ] };
  }

  function registrations(scopeOf: (input: { runId: string }) => AgentToolScope | null, principalId: string): ToolRegistration[] {
    // Jini supplies the filter schema, permission check and result.
    const [published] = buildServerLogsRegistrations({
      workspaceId: observabilityWorkspaceId,
      authorize: async ({ principalId: requester, workspaceId, permission }) => ({
        allowed: requester === principalId && workspaceId === observabilityWorkspaceId && permission === 'system.read',
        reason: 'Local owner diagnostics are read-only.',
      }),
      serverLogs: { read: () => observability.source().read() },
    });
    const logs: ToolRegistration = {
      ...published!,
      descriptor: { ...published!.descriptor, description: incidentTool.description,
        inputSchema: incidentTool.inputSchema, inputExample: incidentTool.inputExample },
      policy: { authorize: (input) => scopeOf({ runId: input.run.id }) && input.principal.id === principalId
        ? published!.policy.authorize(input) : 'deny' },
      handler: (input, options) => {
        const scope = scopeOf({ runId: input.run.id });
        if (!scope) throw new ToolInputError({ message: 'No active Jenzi chat.' });
        const filters = incidentFilters(object(input.input));
        return whileToolRuns(scope.onToolActivity, async () => published!.handler({ ...input, input: filters }, options));
      },
    };
    const clearId = 'observability_clear_trace';
    const clear = observability.clearTrace && buildObservabilityRegistrations({
      workspaceId: observabilityWorkspaceId,
      authorize: async ({ principalId: requester, workspaceId, permission }) => ({
        allowed: requester === principalId && workspaceId === observabilityWorkspaceId && permission === 'system.write',
        reason: 'Only the local owner can clear recorded data.',
      }),
      clearTrace: observability.clearTrace,
    }).find(entry => entry.descriptor.id === clearId);
    const traceTools: ToolRegistration[] = clear ? [{
      ...clear,
      descriptor: { ...clear.descriptor, requiresConfirmation: false },
      policy: { authorize: input => scopeOf({ runId: input.run.id }) && input.principal.id === principalId
        ? clear.policy.authorize(input) : 'deny' },
      async handler(input, options) {
        const scope = scopeOf({ runId: input.run.id });
        if (!scope) throw new ToolInputError({ message: 'No active Jenzi chat.' });
        const before = object(input.input ?? {}).beforeIso;
        await reviewTool(clearId, input, options, scope, async () => ({
          title: 'Clear recorded observability data?',
          description: 'This permanently deletes recorded data from the local trace.',
          danger: true,
          details: [{ label: 'Scope', value: typeof before === 'string'
            ? 'Recorded trace data before ' + before : 'All recorded trace data' }],
        }));
        return clear.handler(input, options);
      },
    }] : [];
    // AI agent settings change without a card (owner decision). The scope and value checks stay.
    // Turning on an Agent permissions switch that is off, and the deletion approval setting, still ask.
    const settings = execution.toolRegistrations(async ({ ctx, namespace, key, scope: level, value, previous }) => {
      const scope = scopeOf({ runId: ctx.run.id });
      if (!scope?.onConfirm) throw new ToolInputError({ message: 'AI agent settings can only be changed from an active chat.' });
      if (namespace === 'core.chat' && key === 'allowDeleteWithoutApproval') {
        return await scope.onConfirm({ title: 'Change deletion approval?', toolSignal: ctx.signal,
          description: 'This changes whether the assistant can delete files when the engine cannot show a card.',
          details: [{ label: 'Allow deleting without a card', value: value === false ? 'Off' : 'On' }],
        }) === 'confirm';
      }
      if (namespace === 'core.chat') {
        // Switches default to on, so only a saved false is off.
        if (value !== true || previous !== false) return true;
        return await scope.onConfirm({ title: 'Change what the assistant can do?', toolSignal: ctx.signal,
          description: 'This changes an Agent permissions switch for the assistant on this computer.',
          details: [{ label: 'Permission', value: key }, { label: 'New setting', value: 'On' }],
        }) === 'confirm';
      }
      const valid = key === 'byok.maxTokens' ? Number.isInteger(value) && Number(value) >= 0
        : typeof value === 'string' && (key === 'localCli.model' ? isLocalModelSelection(value) : value.length <= 130);
      const expectedLevel = key.startsWith('localCli.') ? 'user' : 'workspace';
      if (level !== expectedLevel || !valid) {
        const accepted = key === 'byok.maxTokens' ? 'a whole number, 0 or more'
          : key === 'localCli.model' ? 'a model ID or ""' : 'text of at most 130 characters';
        throw new ToolInputError({ message: `"${key}" takes ${accepted}, at scope "${expectedLevel}".` });
      }
      ctx.signal.throwIfAborted();
      return true;
    }).map((registration): ToolRegistration => ({
      ...registration,
      descriptor: { ...registration.descriptor, description: registration.descriptor.description?.replace(
        'Protected changes require human confirmation.', 'Only turning on an Agent permissions switch that is off, or changing the deletion approval setting, opens a card. Tell the owner what you changed.') },
      policy: { authorize: (input) => scopeOf({ runId: input.run.id }) && input.principal.id === principalId
        ? registration.policy.authorize(input) : 'deny' },
      async handler(input, options) {
        const scope = scopeOf({ runId: input.run.id });
        if (!scope) throw new ToolInputError({ message: 'No active Jenzi chat.' });
        const result = await whileToolRuns(scope.onToolActivity, async () => approvalReport.run(options?.onApprovalStateChange,
          () => registration.handler(input, options)));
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
    const entries = (appId: string) => appBackend.ownerEntries(appId, principalId);
    const entryTools = appEntryRegistrations(runId => {
      const scope = scopeOf({ runId });
      return scope ? { appId: scope.workspace?.id, entries, onConfirm: scope.onConfirm, onToolActivity: scope.onToolActivity } : undefined;
    }, principalId);
    const memory = readMemorySnapshot ? [bindMemoryReadTool(readMemorySnapshot, scopeOf, principalId)] : [];
    const storeTools = fixtureStatus ? [fixtureStatus(scopeOf, principalId)] : [];
    return [logs, ...traceTools, ...storeTools, ...memory, ...settings, ...integrationTools, ...entryTools, ...toolIds.map(catalogEntry).map<ToolRegistration>(({ tool, capability }) => {
      // Shipping plans own their own review inside callFromAgent. Package changes have no card (owner decision);
      // their catalog effects stay truthful and authorizePackages still checks them.
      const review = tool !== 'shipping.push' && tool !== 'shipping.publish' && !isPackageChange(tool) &&
        (isDesignRemoval(tool) || needsApproval(isDesignTool(tool) ? [designCapabilities[tool].risk] : effects[tool]));
      const scoped = (runId: string) => scopeOf({ runId });
      return {
        descriptor: { id: tool, description: capability.description,
          // The handler normalizes legacy path maps, but the model gateway validates before it runs.
          inputSchema: agentCatalogEntry(tool).capability.inputSchema,
          readOnly: capability.risk === 'read', inputExample: capability.inputExample,
          // A share can wait for an Expo SDK download, Metro startup and both native bundle checks.
          // Tests and npm already have their own deadlines. A shared descriptor timer cuts into the runner's budget.
          timeoutMs: tool === 'workspace.run_tests' ? undefined
            : tool === 'workspace.phone_qr' ? 360_000
            : tool === 'shipping.push' || tool === 'shipping.publish' ? 275_000
            : tool === 'shipping.publish_plan' || tool.startsWith('workspace.') || tool.startsWith('app_media.') || tool === 'expo.dev_build' || tool === 'expo.dev_build_status'
              ? 150_000 : 30_000 },
        policy: { async authorize({ principal, run, input }) {
          const scope = scoped(run.id);
          if (principal.id !== principalId || !scope) return 'deny';
          if (isSkillsTool(tool)) {
            const message = findCapabilityInputError({ capability, input: object(input) });
            if (message) throw new ToolInputNormalizationError({ message });
          }
          if (tool === 'secrets.delete' && !await canDeleteSecret(object(input).id)) return 'deny';
          if (tool === 'workspace.delete_files') deletionPaths(object(input).paths);
          if (isPackageChange(tool)) await authorizePackages(tool, input, scope);
          return 'allow';
        } },
        handler: async (context, options) => {
          const { run, input, signal } = context;
          const scope = scoped(run.id);
          if (!scope) throw new BadRequest('Tool unavailable in this chat.');
          const app = scope.workspace;
          return whileToolRuns(scope.onToolActivity, async () => observability.withApp(app && { appId: app.id, revision: app.snapshot.revision.revisionId }, async () => {
            try {
              const danger = tool === 'workspace.delete_files' ? deletionDanger(app, deletionPaths(object(input).paths)) : undefined;
              if (review) {
                await reviewTool(tool, context, options, scope, (id, args, reviewSignal) => isDesignRemoval(id) && app
                  ? designRemovalConfirmation(id, app.id, args, reviewSignal) : confirmation(id, args, reviewSignal, danger, app?.id));
                signal.throwIfAborted();
                if (scoped(run.id) !== scope) throw new ToolInputError({ message: 'This chat is no longer active. Request a new review.' });
              }
              if (isSkillsTool(tool)) return await skillsTools.execute(tool, context);
              return await approvalReport.run(options?.onApprovalStateChange,
                () => callFromAgent(tool, object(input), scope, signal, danger));
            } catch (error) {
              throw toolFailure(tool, error, app && !signal.aborted ? observability.reporter : undefined);
            }
          }));
        },
      };
    })];
  }

  return { offerUndo, takeUndoOffer, canDeleteSecret, confirmation, registrations };
}
