export { lanAddress, phoneStartStep, privateAddress } from '@jenzi/preview/server';
import { channel } from 'node:diagnostics_channel';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { preview as serveStatic } from 'vite';
import {
  createExpoPreview, createPreviewBuildCache, ExpoSetupRequired, isLinkedScaffold, isLinkedSourcePath, linkedLayout, linkedStarterFiles,
  compileReactAssets, expoWebCapture, renderReactPreview, renderVuePreview, type ExpoPreviewRuntime, type LinkedPreviewListeners,
} from '@jenzi/preview/server';
import { listenTcp, type PortPlan } from '../../port-plan.ts';
import { bindExpoPhoneRuntime } from '../phone-runtime.ts';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { startEmbeddedVite } from '../../embedded-vite.ts';
import { expoAppFiles, expoDependencies, expoFacesFiles } from '../../starter.ts';
import { dependencyNames, dependencyPins, packageNameForImport } from '../../dependencies.ts';
import { previewErrorScript } from '../../../src/shared/preview-errors.mjs';
import { enableStaticPreviewStorage, previewStorageScript } from '../../../src/shared/preview-storage.ts';
import { appFaces, FacesManifestError, appIdPattern, sourceLayout } from '../../../src/shared/contracts.ts';
import { initialBoard, maxTitleLength, reduceBoard } from '../../../../../examples/linked-task-list/core/logic.ts';
import type { Board, Command } from '../../../../../examples/linked-task-list/core/types.ts';
import type { WorkspacePreviewHost, WorkspacePreviewPort } from '../../projects.ts';

export { buildCheck, coreImportError, ExpoSetupRequired, expoRegistry, InvalidBoardCommand, isCorePlatformImport, observePreview, type LinkedPreviewListeners } from '@jenzi/preview/server';
export { phonePng, WorkspaceBuildError } from '@jenzi/preview/server';

const linkedTemplate = fileURLToPath(new URL('../../../../../examples/linked-task-list/', import.meta.url));

/** Phone shots build from the mobile entry, even when an unrelated web face is available. */
export async function phoneCaptureHtml(expo: ExpoPreviewRuntime<Board>, files: Record<string, string>, screen?: string) {
  const legacy = sourceLayout(Object.keys(files)) === 'src';
  const { mobile, core } = linkedLayout(files);
  return expoWebCapture({ files, modules: await expo.linked.sdkModules(), screen,
    entry: legacy ? 'src/App.tsx' : mobile + '/src/App.tsx', core: legacy ? 'src/rules/' : core + '/' });
}
const shellRoot = fileURLToPath(new URL('../../../', import.meta.url));
const vueRuntime = new URL('../../../assets/vue/vue.runtime.esm-browser.prod.js', import.meta.url);
export const provisionLinkedStarter = () => linkedStarterFiles(linkedTemplate);

export function bindExpoPreview(dataDir: string, origin: string, portPlan: PortPlan, linkedPreview?: LinkedPreviewListeners,
  serverOrigin?: (id: string) => string | undefined,
  reporter?: Pick<ErrorReporter, 'record'>, metroFetch?: typeof fetch): ExpoPreviewRuntime<Board> {
  return createExpoPreview(dataDir, origin, portPlan, { expoAppFiles, expoFacesFiles, expoDependencies }, {
    linkedTemplate, linkedWebModules: join(shellRoot, 'node_modules'), shellStaticRoot: shellRoot, listenTcp, metroFetch, runPhone: bindExpoPhoneRuntime(portPlan, reporter), reporter, enableStaticPreviewStorage, previewErrorScript,
    serveStatic: config => startEmbeddedVite(() => serveStatic(config)),
    ...(serverOrigin && { serverOrigin }),
    isAppId: id => appIdPattern.test(id),
    linkedBoard: { initialBoard, maxTitleLength, reduceBoard: ({ command, ...input }) => reduceBoard({ ...input, command: command as Command }) },
  }, linkedPreview);
}

/** Use the same app-scoped stop that closes the phone stream and releases its Metro lease. */
export async function stopLivePhonePreview(phone: Pick<ExpoPreviewRuntime<Board>['phone'], 'status' | 'stop'>, id: string) {
  if (phone.status(id) === 'stopped') throw new Error('That phone preview is not running.');
  try { await phone.stop(id); }
  catch { throw new Error('Jenzi could not stop that phone preview.'); }
}

const previewBuilds = channel('jenzi.preview.build');
const webRenderHost = {
  root: shellRoot,
  resolveRuntime: (specifier: string) => fileURLToPath(import.meta.resolve(specifier)),
  dependencyNames, packageNameForImport, errorScript: previewErrorScript, storageScript: previewStorageScript,
};

export function bindWorkspacePreview(location: (id: string) => string, expo: ExpoPreviewRuntime<Board>,
  host: WorkspacePreviewHost): WorkspacePreviewPort {
  async function assertExpoInstalled() { if (!await expo.installed()) throw new ExpoSetupRequired(); }
  const compiler: Parameters<typeof createPreviewBuildCache>[1] = {
    faces: appFaces, invalidSource: error => error instanceof FacesManifestError, restoredMobile: host.hasMobile,
    isSetupRequired: (error): error is Error => error instanceof ExpoSetupRequired,
    assertExpoInstalled,
    linkedPhoneInstalled: () => expo.linked.installed(),
    async build(id, platform, files, signal, assetBytes, assetRevision) {
      if (Object.keys(files).length) previewBuilds.publish({ appId: id, platform });
      if (platform === 'linked') {
        const directory = join(location(id), 'deps');
        return { preview: null, reservation: await expo.linked.render(id, files, signal, { directory, pins: await dependencyPins(directory), assetBytes, assetRevision }) };
      }
      if (platform === 'vue') return { preview: await renderVuePreview(webRenderHost, files, vueRuntime, join(location(id), 'deps'), assetBytes) };
      if (appFaces(platform, files).web) {
        return { preview: await renderReactPreview(webRenderHost, files, join(location(id), 'deps'), sourceLayout(Object.keys(files)), false, assetBytes) };
      }
      // A Mobile app has no web face. Its phone preview runs from the approved SDK.
      if (Object.keys(files).length) await assertExpoInstalled();
      return { preview: null };
    },
  };
  const cache = createPreviewBuildCache(host, compiler);
  return {
    ...cache,
    sharedPackages: expo.sharedPackages,
    sharedRequirements: expo.sharedRequirements,
    addSharedPackages: expo.addPackages,
    publicAssets: (id, files, bytes) => compileReactAssets(webRenderHost, files, join(location(id), 'deps'), sourceLayout(Object.keys(files)), bytes),
    staticWeb: (id, files, bytes) =>
      renderReactPreview(webRenderHost, files, join(location(id), 'deps'), sourceLayout(Object.keys(files)), true, bytes),
    async reconcile(isLinkedApp, isLiveReact) {
      for (const [id, seed] of await expo.linked.reconcile(isLinkedApp)) cache.seedLinked(id, seed);
      for (const [id, seed] of await expo.restoreReact(isLiveReact).catch(() => [])) cache.seedReact(id, seed);
    }, close: expo.close, removeApp: expo.removeApp,
    isLinkedScaffold,
    // Each Both app is checked against its own layout: core/ for new apps, packages/core for ones made before slice 2.
    isLinkedSourcePath: (path: string, appFiles?: Record<string, string>) => isLinkedSourcePath(path, appFiles && linkedLayout(appFiles)),
  };
}
