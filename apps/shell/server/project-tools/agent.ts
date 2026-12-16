import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import { findCapabilityInputError } from '@jini-ai/core/contracts/capabilities';
import { appFaces, appKind, appTestWarning, unverifiedUndoDescription, unverifiedUndoTitle,
  type PhonePreviewStatus, type PreviewStatus, type WindowEvent, type WorkspaceSource } from '../../src/shared/contracts.ts';
import { maxPreviewErrorLength, redactPreviewMessage } from '../../src/shared/preview-errors.mjs';
import { appAdminSection, pagePaths, workspacePhonePath } from '../../src/shared/shell-pages.ts';
import { buildCheck, InvalidBoardCommand } from '../composition/slices/preview.ts';
import { dependencyPins, packageRequest, packageRegistry } from '../dependencies.ts';
import { phoneLogsResult } from '../phone-logs.ts';
import { isAgentPluginTool } from '../composition/slices/agent-plugins.ts';
import { isPluginsTool } from '../composition/slices/plugins.ts';
import { isShippingTool } from '../composition/slices/shipping.ts';
import { planFeature } from '../move-feature.ts';
import { sameRepairRevision } from '../preview-repair.ts';
import { phoneSwitch } from '../starter.ts';
import { availableIn, catalogEntry, isDesignTool, type ProjectTool } from './catalog.ts';
import { BadRequest, deletionPaths, fileEntries, revision, sourceFiles, string } from './inputs.ts';
import { asksToStay, runShellNavigation } from './navigation.ts';
import { repairTools, type AgentToolScope, type WorkspaceScope } from './scope.ts';
import type { ProjectToolsRuntime } from './runtime.ts';
import type { createDispatch } from './dispatch.ts';
import type { createAppOpener } from './open-app.ts';
import type { WorkspaceWrites } from './writes.ts';
import type { CaptureDesignPreview } from './capture.ts';

export function createAgentCalls(runtime: ProjectToolsRuntime, helpers: {
  dispatch: ReturnType<typeof createDispatch>; openApp: ReturnType<typeof createAppOpener>; writes: WorkspaceWrites;
  captureDesignPreview: CaptureDesignPreview;
}) {
  const { expo, apps, projects, design, shipping, appearance, secrets, trash, expoBuild, appTests, access, observability, structureFor, previewObservation, registry, onChanged } = runtime;
  const { dispatch, openApp, captureDesignPreview } = helpers;
  const { save, applyStarter, createApp } = helpers.writes;
  const { designId } = design;
  const creating = new WeakSet<AgentToolScope>();
  /** Extract from the bound snapshot. Recheck after staging so edits during compilation cannot publish a stale copy. */
  async function extractFeature(input: Record<string, unknown>, workspace: WorkspaceScope, scope: AgentToolScope, signal: AbortSignal) {
    const name = string(input.name, 80).trim();
    if (!name) throw new BadRequest('Enter a new app name.');
    const expected = revision(input.revision);
    const { id, snapshot } = workspace;
    if (input.id !== id || !sameRepairRevision(expected, snapshot.revision)) {
      throw new BadRequest('Use the open source app and its current revision from workspace.read with includeRevision:true.');
    }
    if (creating.has(scope)) throw new BadRequest('This turn already started creating an app. Check the app list before retrying.');
    creating.add(scope);
    try {
      const files = await planFeature(snapshot.files, input.files);
      const faces = appFaces('react', files);
      const phone = faces.mobile ? await structureFor('mobile-ui') : '';
      const app = await apps.create(name, 'react', async (newId, root) => {
        await projects.initializeFeature(newId, root, files, signal);
        const current = await projects.readSource(id, signal);
        signal.throwIfAborted();
        if (!sameRepairRevision(current.revision, expected)) throw new BadRequest('Source changed. Re-read the feature before extracting it.');
      });
      return { id: app.id, name, faces, sourceUnchanged: true,
        guidance: ['The original app is unchanged and still bound to this chat. Continue in the new app’s chat. Check Phone preview separately.', phone].filter(Boolean).join(' ') };
    } catch (error) {
      creating.delete(scope);
      throw error;
    }
  }

  async function createForTurn(input: Record<string, unknown>, scope: AgentToolScope, signal: AbortSignal) {
    if (creating.has(scope)) throw new BadRequest('This turn already started creating an app. Check the app list before retrying.');
    creating.add(scope);
    const app = await createApp(input).catch(error => { creating.delete(scope); throw error; });
    // Keep the latch once saved, even if binding fails. Never retry the creation.
    try {
      const snapshot = await projects.readSource(app.id, signal);
      const root = await apps.root(app.id);
      signal.throwIfAborted();
      const { turnId } = projects.beginTurn(app.id, snapshot, root);
      scope.workspace = { id: app.id, snapshot, turnId };
    } catch {
      throw new ToolInputError({ message: 'App saved (' + app.id + '). Use apps.open and continue in its app chat. Do not create it again.' });
    }
    const starter = {
      react: 'Empty React app. Write web/src/App.jsx or web/src/main.jsx and put shared logic in core/.',
      expo: 'Empty Expo app. Write mobile/src/App.tsx and core/hooks.ts together. For example, import Host and Switch from @expo/ui, bind [quiet, setQuiet] with useState(false) and put this inside Host: ' + phoneSwitch,
      linked: 'Both starts with a task list. Read and replace the sample views in web/src/App.tsx and mobile/src/App.tsx and their shared rules in core/. Preserve pinned manifests and entry points.',
      vue: 'Use the existing Vue layout under src/.',
    };
    return { ...app, guidance: ['Use workspace.read now.', starter[app.platform], await structureFor(app.platform),
      'Use workspace.write_files and workspace.build in this turn. Finish with apps.open on Preview.',
      app.platform === 'expo' || app.platform === 'linked' ? 'The owner starts Phone preview to check both bundles before scanning the QR.' : '',
    ].filter(Boolean).join(' ') };
  }

  function checked(id: string, source: WorkspaceSource) {
    const revision = source.revision.revisionId;
    const kind = appKind(appFaces(source.platform, source.files));
    const build = projects.lastBuild(id);
    const files = Object.keys(source.files).length;
    if (files && kind !== 'mobile' && (!build?.ok || build.revision !== revision)) {
      return { revision, built: false, checked: 'Saved. Web compilation is pending. Check Preview for required setup or build errors.' };
    }
    return { revision, ...buildCheck(kind, files) };
  }

  async function canDeleteSecret(id: unknown, scope: AgentToolScope) {
    const row = await secrets.findForRemoval(id);
    return Boolean(row && (!row.appId || row.appId === scope.workspace?.id));
  }

  async function callFromAgent(tool: ProjectTool, args: Record<string, unknown>, scope: AgentToolScope, signal: AbortSignal) {
    signal.throwIfAborted();
    const workspace = scope.workspace;
    if ((scope.previewRepair && !repairTools.has(tool)) || !availableIn(tool, Boolean(workspace))) throw new BadRequest('Tool unavailable in this chat.');
    const input = (tool === 'workspace.write_files' || tool === 'apps.add_face') && args.files !== undefined
      ? { ...args, files: fileEntries(args.files) } : args;
    const error = findCapabilityInputError({ capability: catalogEntry(tool).capability, input });
    if (error) throw new BadRequest(error);
    if (isPluginsTool(tool) || isAgentPluginTool(tool)) return dispatch(tool, input, signal);
    if (tool === 'settings.local_access.get') return access.get();
    if (tool === 'settings.local_access.set') {
      const result = await access.set(input.mode, signal, scope.onConfirm);
      scope.onLocalAccessChanged?.(result.mode);
      if (result.mode === 'locked' && scope.windowId) {
        scope.onLanding?.({ type: 'navigate', route: pagePaths.settings + '?tab=agents', actor: 'agent' });
      }
      return result;
    }
    if (tool === 'observability.status') return observability.status();
    if (tool === 'apps.create') return createForTurn(input, scope, signal);
    if (tool === 'apps.open') return openApp({ args, scope, signal });
    if (tool === 'shell.page_context') return scope.pageContext ?? null;
    if (tool === 'shell.open_page' || tool === 'shell.back' || tool === 'shell.forward') return runShellNavigation({ tool, args, scope });
    if (tool === 'apps.delete' || tool === 'apps.trash') return trash.moveApp(args.id, 'agent', signal);
    if (tool === 'appearance.get') {
      const { imported: _css, ...look } = await appearance.get();
      return look;
    }
    if (tool === 'appearance.set' || tool === 'appearance.import') {
      const { imported: _css, ...look } = await (tool === 'appearance.set' ? appearance.set(args, signal) : appearance.importTheme(args, signal));
      return look;
    }
    if (tool === 'appearance.export') return appearance.exportActive();
    if (tool === 'secrets.list') return (await secrets.list()).filter(({ appId }) => !appId || appId === workspace?.id);
    if (tool === 'secrets.delete' && !await canDeleteSecret(args.id, scope)) throw new BadRequest('Secret not found.');
    if (tool === 'secrets.delete' || tool === 'trash.list' || tool === 'trash.restore' || tool === 'trash.purge')
      return dispatch(tool, args, signal);
    if (!workspace) return dispatch(tool, args, signal);
    if (tool === 'shipping.connect') {
      const result = await shipping.dispatch('shipping.connect', { id: workspace.id }, signal);
      if (!result || !('href' in result) || typeof result.href !== 'string') throw new BadRequest('Publishing setup is unavailable.');
      const queued = Boolean(scope.windowId && scope.onLanding && !asksToStay(scope.userMessage ?? ''));
      if (queued) scope.onLanding?.({ type: 'navigate', route: result.href, actor: 'agent' });
      return { ...result, queued };
    }
    if (isShippingTool(tool)) return shipping.dispatch(tool, { ...args, id: workspace.id }, signal, scope);
    if (tool === 'workspace.backend_admin') {
      const section = appAdminSection(args.section) ?? 'people';
      const result = await dispatch(tool, { id: workspace.id, section, entry: args.entry === undefined ? undefined : string(args.entry, 200) }, signal);
      const queued = Boolean(scope.windowId && scope.onLanding && !asksToStay(scope.userMessage ?? ''));
      if (queued) scope.onLanding?.({ type: 'navigate', route: result.href, actor: 'agent' });
      return { ...result, queued };
    }
    if (tool === 'workspace.backend_status' || tool === 'workspace.backend_enable' || tool === 'workspace.backend_stop') {
      return dispatch(tool, { id: workspace.id }, signal);
    }
    if (tool === 'workspace.board') {
      if ((await apps.find(workspace.id)).platform !== 'linked') throw new BadRequest('The Board is available only in linked apps.');
      try { return expo.linked.board(workspace.id, args.command); }
      catch (error) {
        if (error instanceof InvalidBoardCommand) throw new BadRequest(error.message);
        throw error;
      }
    }
    if (tool === 'workspace.preview_status') {
      const id = workspace.id;
      const mobileRepair = scope.previewRepair?.diagnostic.kind === 'bundle';
      let lastBuild = projects.lastBuild(id, mobileRepair ? 'mobile' : 'web');
      if (scope.previewRepair && lastBuild?.error) lastBuild = { ...lastBuild, error: redactPreviewMessage(lastBuild.error, maxPreviewErrorLength) };
      const faces = appFaces(workspace.snapshot.platform, workspace.snapshot.files);
      const phone = faces.mobile && !scope.previewRepair
        ? { lastBuild: projects.lastBuild(id, 'mobile'), lastGood: projects.lastPhone(id)?.revision } : undefined;
      const status: PreviewStatus = { lastBuild: faces.web || mobileRepair ? lastBuild : phone?.lastBuild ?? null,
        ...(phone && { phone }), ...previewObservation(id, scope.windowId) };
      return scope.previewRepair ? { ...status, repairDiagnostic: scope.previewRepair.diagnostic } : status;
    }
    if (tool === 'workspace.phone_logs') {
      if (!appFaces(workspace.snapshot.platform, workspace.snapshot.files).mobile) throw new BadRequest('This app does not use Expo.');
      return phoneLogsResult(expo.phone.logs(workspace.id), expo.phone.status(workspace.id));
    }
    if (tool === 'workspace.phone_qr') {
      const { id, snapshot: { platform } } = workspace;
      if (!appFaces(platform, workspace.snapshot.files).mobile) throw new BadRequest('This app does not use Expo.');
      if (args.action === 'stop') {
        await expo.phone.stop(id);
        return { status: 'stopped' };
      }
      const installed = await (platform === 'linked' ? expo.linked.installed() : expo.installed());
      signal.throwIfAborted();
      const status: PhonePreviewStatus = installed ? expo.phone.status(id) : 'sdk-required';
      if (args.action === 'status') {
        const revision = expo.phone.checkedRevision(id);
        if (!revision) return { status };
        const current = (await projects.readSource(id, signal)).revision.revisionId;
        return { status, revision, stale: revision !== current };
      }
      return { status: status === 'stopped' ? 'pending' : status, route: workspacePhonePath(id) };
    }
    if (tool === 'design.preview.capture') return captureDesignPreview(workspace.id, input, signal, scope);
    if (tool === 'design.screen.read') return design.readForAgent(workspace.id, args, signal);
    if (typeof tool === 'string' && isDesignTool(tool)) return design.dispatch(tool, workspace.id, args, signal, scope.designTurn);
    const scopedInput = { ...input, id: workspace.id, revision: workspace.snapshot.revision };
    if (tool === 'workspace.check_code') {
      return dispatch(tool, { id: workspace.id, revision: workspace.snapshot.revision }, signal);
    }
    if (tool === 'workspace.rename_app') {
      const app = await dispatch('apps.rename', { id: workspace.id, name: string(args.name, 80) }, signal);
      workspace.renamedApp = app;
      return app;
    }
    if (tool === 'workspace.read') {
      const output = await projects.readSource(workspace.id, signal);
      if (typeof args.path === 'string') {
        const path = args.path;
        if (!Object.hasOwn(output.files, path)) throw new BadRequest('File not found in this project.');
        return { path, content: output.files[path] };
      }
      workspace.snapshot = output;
      return { platform: output.platform, files: Object.keys(output.files),
        ...(args.includeRevision === true && { id: workspace.id, revision: output.revision }) };
    }
    if (tool === 'workspace.terminal') {
      if (!scope.windowId || scope.pageContext?.page !== 'workspace' || scope.pageContext.appId !== workspace.id || !scope.onTerminal) {
        throw new BadRequest('Open the app Workbench in this window first.');
      }
      const action = args.action as Extract<WindowEvent, { type: 'terminal' }>['action'];
      scope.onTerminal({ type: 'terminal', action, appId: workspace.id });
      return { requested: true, action };
    }
    if (tool === 'workspace.turns') {
      return (await projects.listTurns(workspace.id)).map(({ changes, ...turn }) => ({
        ...turn, changes: changes.map(({ path, interleaved, unverified }) => ({ path, interleaved, unverified })),
      }));
    }
    if (tool === 'workspace.run_tests') {
      const id = workspace.id;
      const review = await appTests.review(id, signal, scope.windowId ?? '');
      if (review.status !== 'approval') return review;
      try {
        if (!scope.windowId || !scope.onConfirm || await scope.onConfirm({
          title: 'Run this app’s tests?', description: appTestWarning,
          binding: { operation: tool, appId: id, revision: review.revision, review: review.token },
          details: [{ label: 'App', value: review.app }, { label: 'Revision', value: review.revision },
            { label: 'Test script', value: review.script }, ...review.tests.map(path => ({ label: 'Test file', value: path }))],
        }) !== 'confirm') return { status: 'declined', message: 'Tests require one-time approval in the owner window.' };
        return await appTests.execute(id, review.token, signal, scope.windowId);
      } finally { appTests.cancel(review.token); }
    }
    if (tool === 'workspace.undo_turn') {
      const turnId = designId(args.turnId, 'turn');
      let result = await projects.undoTurn(workspace.id, turnId, signal, workspace.turnId);
      if (result.confirmationRequired) {
        const paths = result.confirmationRequired;
        if (!scope.onConfirm || await scope.onConfirm({ title: unverifiedUndoTitle, description: unverifiedUndoDescription,
          details: paths.map(path => ({ label: 'File', value: path })) }) !== 'confirm') {
          throw new ToolInputError({ message: 'Undo was not approved. No files were changed.' });
        }
        result = await projects.undoTurn(workspace.id, turnId, signal, workspace.turnId,
          current => current.length === paths.length && current.every((path, i) => path === paths[i]));
      }
      const { workspace: restored, ...output } = result;
      if (restored) {
        workspace.snapshot = restored;
        workspace.updated = restored;
      }
      return { ...output, revision: restored?.revision };
    }
    if (tool === 'expo.dev_build') {
      return expoBuild.start({ id: workspace.id, files: workspace.snapshot.files, signal,
        packages: await dependencyPins(join(apps.location(workspace.id), 'deps')) });
    }
    if (tool === 'expo.dev_build_status') return expoBuild.status({ id: workspace.id, signal });
    if (tool === 'workspace.add_package') return projects.addPackage(workspace.id, packageRequest(args), packageRegistry(registry), signal, expo.sdkRange);
    if (tool === 'apps.move_feature') return extractFeature(input, workspace, scope, signal);
    if (tool === 'apps.add_face') {
      if (args.id !== undefined && args.id !== workspace.id) throw new BadRequest('Open this app before adding a face.');
      if (args.face !== 'mobile' && args.face !== 'web') throw new BadRequest('Choose web or mobile.');
      if (!Array.isArray(input.files)) throw new BadRequest(`Send the new ${args.face} face's real screens as files; no placeholder screen is saved. Build them on core/.`);
      const guidance = args.face === 'mobile' ? await structureFor('mobile-ui') : '';
      const output = await projects.changeFace(workspace.id, args.face, signal, workspace.snapshot.revision, workspace.turnId, sourceFiles(input.files));
      workspace.snapshot = workspace.updated = output;
      return { platform: output.platform, faces: appFaces(output.platform, output.files), changed: output.changes.map(change => change.path),
        ...(guidance ? { guidance } : {}) };
    }
    if (tool === 'workspace.delete_files') {
      const output = await projects.update({ id: workspace.id, expectedRevision: workspace.snapshot.revision,
        deletePaths: deletionPaths(args.paths), signal, turnId: workspace.turnId });
      workspace.snapshot = workspace.updated = output;
      return { revision: output.revision, deleted: output.changes.map(({ path }) => path) };
    }
    if (tool === 'workspace.write_files' || tool === 'workspace.apply_starter') {
      const repair = scope.previewRepair;
      if (repair) {
        if (repair.writeAttempted) throw new ToolInputError({ message: 'This Preview repair has already attempted its one source batch.' });
        if (!sameRepairRevision(workspace.snapshot.revision, repair.revision)) throw new ToolInputError({ message: 'The source changed before repair could save.' });
        repair.writeAttempted = true;
        const paths = Object.keys(sourceFiles(fileEntries(input.files)));
        const otherFace = repair.diagnostic.kind === 'bundle' ? /^(?:apps\/)?web\// : /^(?:apps\/)?mobile\//;
        if (paths.some(path => otherFace.test(path))) {
          throw new ToolInputError({ message: 'Repair only the failing face or its shared logic.' });
        }
      }
      const guidance = !repair && args.platform === 'expo' && workspace.snapshot.platform === 'react'
        ? await structureFor('mobile-ui') : '';
      const output = tool === 'workspace.apply_starter' ? await applyStarter(workspace.id, signal, workspace.turnId)
        : await save(scopedInput, signal, false, workspace.turnId);
      if (repair) repair.writtenRevision = output.revision;
      workspace.snapshot = output;
      if (output.changes.length) workspace.updated = output;
      return { platform: output.platform, files: Object.keys(output.files),
        ...(guidance ? { guidance } : {}),
        ...checked(workspace.id, output),
        changed: output.changes.map(({ path }) => path) };
    }
    if (tool === 'workspace.build' || tool === 'workspace.refresh_preview') {
      const view = await projects.readPreview(workspace.id, { force: true, signal });
      const source = await projects.readSource(workspace.id, signal);
      const web = projects.lastBuild(workspace.id);
      if (view.error && (!view.needsExpoSdk || web?.ok === false && web.revision === source.revision.revisionId)) {
        onChanged(workspace.id);
        throw new ToolInputError({ message: view.error });
      }
      const status = checked(workspace.id, source);
      return view.needsExpoSdk ? { ...status, needsExpoSdk: true } : status;
    }
    throw new BadRequest('Tool unavailable in this chat.');
  }

  return { callFromAgent, canDeleteSecret };
}
