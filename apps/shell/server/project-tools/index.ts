import type { PreviewViewLease } from '../../composition/preview-contract.ts';
import { hasReactWeb, type PreviewObservation } from '../../src/shared/contracts.ts';
import { createAppTests } from '../app-tests.ts';
import { type ShellObservability, type ReadMemorySnapshot } from '../composition/observability.ts';
import { bindAgentPlugins } from '../composition/slices/agent-plugins.ts';
import { bindAppBackend } from '../composition/slices/app-backend.ts';
import { bindAppDirectory, workspaceScaffold } from '../composition/slices/apps.ts';
import { createAppearance } from '../composition/slices/appearance.ts';
import { bindExpoBuild, type EasRunner } from '../composition/slices/expo-build.ts';
import type { ExecutionSettings } from '../composition/slices/execution.ts';
import { bindIntegrations } from '../composition/slices/integrations.ts';
import { bindPlugins } from '../composition/slices/plugins.ts';
import { bindExpoPreview, bindWorkspacePreview, stopLivePhonePreview, type LinkedPreviewListeners } from '../composition/slices/preview.ts';
import { bindSecrets } from '../composition/slices/secrets.ts';
import { bindShipping, type ShippingTransport } from '../composition/slices/shipping.ts';
import type { SkillsManagementTools } from '../composition/slices/skills.ts';
import { storeReadiness, type bindStorePublishing } from '../composition/slices/store-publishing.ts';
import { bindDesignTools, bindTrash, type DesignTools } from '../composition/slices/trash.ts';
import type { LocalAccessPolicy } from '../local-access.ts';
import type { PortPlan } from '../port-plan.ts';
import { createProjects } from '../projects.ts';
import { createAgentCalls } from './agent.ts';
import { domainCatalogEntry, engineToolCatalog } from './catalog.ts';
import { createDesignCapture } from './capture.ts';
import { createConfirmation } from './confirmation.ts';
import { createDispatch } from './dispatch.ts';
import { BadRequest } from './inputs.ts';
import { createAppOpener } from './open-app.ts';
import { createPhonePreview } from './phone.ts';
import { createRegistrations } from './registrations.ts';
import type { ProjectToolsRuntime } from './runtime.ts';
import { repairTools } from './scope.ts';
import { createWorkspaceWrites } from './writes.ts';

export { object, string } from './inputs.ts';
export { BadRequest };
export { engineToolCatalog, serverLogsToolId } from './catalog.ts';
export type { AgentToolScope, WorkspaceScope } from './scope.ts';

/** The same project action entry point handles the shell and the scoped CLI tool server. */
export function createProjectTools(dataDir: string, shellOrigin: string, onChanged: (id: string) => void, portPlan: PortPlan,
  linkedPreview: LinkedPreviewListeners | undefined, previewObservation: (id: string, windowId?: string) => PreviewObservation,
  plugins: Awaited<ReturnType<typeof bindPlugins>>, agentPlugins: Awaited<ReturnType<typeof bindAgentPlugins>>, observability: ShellObservability,
  execution: ExecutionSettings, skillsTools: SkillsManagementTools, appBackend: ReturnType<typeof bindAppBackend>,
  integrations: ReturnType<typeof bindIntegrations> | undefined, ownerId: string, access: LocalAccessPolicy, structureFor: (platform: string) => Promise<string>, shippingTransport?: ShippingTransport,
  readMemorySnapshot?: ReadMemorySnapshot, fixtureStatus?: ReturnType<typeof bindStorePublishing>['registration'], easRunner?: EasRunner) {
  const expo = bindExpoPreview(dataDir, shellOrigin, portPlan, linkedPreview);
  const apps = bindAppDirectory(dataDir, message => { throw new BadRequest(message); });
  const projects = createProjects({ ...apps, scaffold: workspaceScaffold },
    host => bindWorkspacePreview(apps.location, expo, host), onChanged, observability.reporter);
  const openPreviewView = (id: string): PreviewViewLease => expo.openView(id, projects.isLiveReact);
  const design: DesignTools = bindDesignTools(dataDir);
  const secrets = bindSecrets(dataDir, apps.list);
  const shipping = bindShipping({ projects: { location: apps.location, summary: apps.summary, readShippingSource: projects.readShippingSource }, appBackend, origin: shellOrigin, ownerId, secrets, transport: shippingTransport });
  const expoBuild = bindExpoBuild({ dataDir, secrets, run: easRunner });
  const appTests = createAppTests({ readSource: projects.readSource, summary: apps.summary, root: apps.root });
  const appearance = createAppearance(dataDir);
  const trash = bindTrash(dataDir, { listApps: apps.list, readApp: apps.summary, design, clearProjectSecrets: secrets.clearProject,
    withAppRemoval: (target, move) => projects.withAppRemoval(target, async () => {
      await appBackend.release(target.id);
      return move();
    }),
  });
  const registry = process.env.JENZI_NPM_REGISTRY;
  const runtime: ProjectToolsRuntime = {
    dataDir, shellOrigin, onChanged, portPlan, linkedPreview, previewObservation, plugins, agentPlugins, observability, execution,
    skillsTools, appBackend, integrations, ownerId, access, structureFor, shippingTransport, readMemorySnapshot, fixtureStatus, easRunner,
    expo, apps, projects, design, secrets, shipping, expoBuild, appTests, appearance, trash, registry,
  };
  const writes = createWorkspaceWrites({ apps, projects, onChanged });
  const captureDesignPreview = createDesignCapture({ projects, expo, design });
  const openApp = createAppOpener({ apps, projects, design });
  const dispatch = createDispatch(runtime, { captureDesignPreview, writes });
  const { callFromAgent, canDeleteSecret } = createAgentCalls(runtime, { dispatch, openApp, writes, captureDesignPreview });
  const confirmation = createConfirmation(runtime);
  const registrations = createRegistrations(runtime, { callFromAgent, canDeleteSecret });
  const { openPhonePreview, lastGoodPhone } = createPhonePreview({ expo, apps, projects, onChanged });

  return { dispatch, shipping, design, registrations, confirmation, beginTurn: projects.beginTurn, finishTurn: projects.finishTurn, openPreviewView,
    clearReactRestore: projects.clearReactRestore, readSource: projects.readSource, openPhonePreview, lastGoodPhone,
    checkedPhoneRevision: expo.phone.checkedRevision, liveMetro: expo.phone.liveMetro,
    stopPhonePreview: (id: string) => stopLivePhonePreview(expo.phone, id),
    engineToolCatalog: (workspace: boolean, appEntries?: boolean, repair?: boolean) =>
      [...engineToolCatalog(workspace, appEntries, !!readMemorySnapshot),
        ...(workspace && fixtureStatus ? [domainCatalogEntry(storeReadiness)] : [])].filter(({ tool }) => !repair || repairTools.has(tool)),
    appEntriesAvailable: async (id: string) => hasReactWeb(await apps.summary(id)) && await appBackend.available(id),
    expoInstalled: (platform: 'expo' | 'linked') => platform === 'linked' ? expo.linked.installed() : expo.installed(),
    installApprovedExpo: (platform: 'expo' | 'linked', signal: AbortSignal) =>
      platform === 'linked' ? expo.linked.installApproved(signal) : expo.installApproved(signal),
    watchSource: projects.watchSource, readApp: apps.summary, lastBuild: projects.lastBuild, root: apps.root, close: projects.close,
    reconcilePreview: projects.reconcilePreview, linkedMarker: projects.linkedMarker };
}
