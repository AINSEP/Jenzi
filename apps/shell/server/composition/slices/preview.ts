import { channel } from 'node:diagnostics_channel';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { preview as serveStatic } from 'vite';
import {
  createExpoPreview, createPreviewBuildCache, ExpoSetupRequired, isLinkedScaffold, isLinkedSourcePath, linkedStarterFiles,
  renderReactPreview, renderVuePreview, type ExpoPreviewRuntime, type LinkedPreviewListeners,
} from '@jenzi/preview/server';
import { listenTcp, type PortPlan } from '../../port-plan.ts';
import { bindExpoPhoneRuntime } from '../phone-runtime.ts';
import { startEmbeddedVite } from '../../embedded-vite.ts';
import { expoAppFiles, expoDependencies } from '../../starter.ts';
import { dependencyNames, packageNameForImport } from '../../dependencies.ts';
import { maxPreviewErrorLength, previewErrorScript, redactPreviewMessage } from '../../../src/shared/preview-errors.mjs';
import { enableStaticPreviewStorage, previewStorageScript } from '../../../src/shared/preview-storage.ts';
import { appIdPattern } from '../../../src/shared/contracts.ts';
import { initialBoard, maxTitleLength, reduceBoard } from '../../../../../examples/linked-task-list/packages/core/logic.ts';
import type { Board, Command } from '../../../../../examples/linked-task-list/packages/core/types.ts';
import type { WorkspacePreviewHost, WorkspacePreviewPort } from '../../projects.ts';

export { ExpoSetupRequired, expoRegistry, InvalidBoardCommand, observePreview, type LinkedPreviewListeners } from '@jenzi/preview/server';

const linkedTemplate = fileURLToPath(new URL('../../../../../examples/linked-task-list/', import.meta.url));
const shellRoot = fileURLToPath(new URL('../../../', import.meta.url));
const vueRuntime = new URL('../../assets/vue/vue.runtime.esm-browser.prod.js', import.meta.url);
export const provisionLinkedStarter = () => linkedStarterFiles(linkedTemplate);

export function bindExpoPreview(dataDir: string, origin: string, portPlan: PortPlan, linkedPreview?: LinkedPreviewListeners): ExpoPreviewRuntime<Board> {
  return createExpoPreview(dataDir, origin, portPlan, { expoAppFiles, expoDependencies }, {
    linkedTemplate, shellStaticRoot: shellRoot, listenTcp, runPhone: bindExpoPhoneRuntime(portPlan), enableStaticPreviewStorage, previewErrorScript,
    serveStatic: config => startEmbeddedVite(() => serveStatic(config)),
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
  const compiler: Parameters<typeof createPreviewBuildCache>[1] = {
    lastGoodExpo: expo.lastGood,
    isSetupRequired: (error): error is Error => error instanceof ExpoSetupRequired,
    redactBuildDiagnostic: message => redactPreviewMessage(message, maxPreviewErrorLength),
    async assertExpoInstalled() { if (!await expo.installed()) throw new ExpoSetupRequired(); },
    async build(id, platform, files, signal) {
      if (Object.keys(files).length) previewBuilds.publish({ appId: id, platform });
      if (platform === 'linked') return { preview: null, reservation: await expo.linked.render(id, files, signal) };
      if (platform === 'react') return { preview: await renderReactPreview(webRenderHost, files, join(location(id), 'deps')) };
      if (platform === 'vue') return { preview: await renderVuePreview(webRenderHost, files, vueRuntime) };
      if (!Object.keys(files).length) return { preview: null };
      return { preview: null, reservation: await expo.render(id, files, signal) };
    },
  };
  const cache = createPreviewBuildCache(host, compiler);
  return {
    ...cache, async reconcile(isLinkedApp, isLiveReact) {
      for (const [id, seed] of await expo.linked.reconcile(isLinkedApp)) cache.seedLinked(id, seed);
      for (const [id, seed] of await expo.restoreReact(isLiveReact).catch(() => [])) cache.seedReact(id, seed);
    }, close: expo.close, removeApp: expo.removeApp,
    isLinkedScaffold, isLinkedSourcePath,
  };
}
