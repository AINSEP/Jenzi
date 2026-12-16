import { randomBytes } from 'node:crypto';
import { ToolInputError } from '@jini-ai/core';
import { checkAppCode } from '../app-code-checks.ts';
import { isAgentPluginTool } from '../composition/slices/agent-plugins.ts';
import { isPluginsTool } from '../composition/slices/plugins.ts';
import { isShippingTool } from '../composition/slices/shipping.ts';
import { DEFAULT_CONFIRMATION_TTL_MS } from '@jini-ai/ui/mcp-ui/surfaces';
import { hasReactWeb, type Operations } from '../../src/shared/contracts.ts';
import { appAdminPath, appAdminSection } from '../../src/shared/shell-pages.ts';
import { testPaths } from '../app-test-layout.ts';
import { sameRepairRevision } from '../preview-repair.ts';
import type { CaptureDesignPreview } from './capture.ts';
import { BadRequest, revision, string } from './inputs.ts';
import type { ProjectToolsRuntime } from './runtime.ts';
import type { WorkspaceWrites } from './writes.ts';

export function createDispatch(runtime: ProjectToolsRuntime, helpers: {
  captureDesignPreview: CaptureDesignPreview; writes: WorkspaceWrites;
}) {
  const { expo, apps, projects, design, shipping, plugins, agentPlugins, observability, appearance, secrets, trash, expoBuild, appTests, appBackend, onChanged } = runtime;
  const { captureDesignPreview } = helpers;
  const { save, applyStarter, createApp } = helpers.writes;
  const { designId } = design;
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
  function dispatch<K extends keyof Operations>(tool: K, input: Operations[K]['input'], signal: AbortSignal): Promise<Operations[K]['output']>;
  function dispatch(tool: unknown, input: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  async function dispatch(tool: unknown, input: Record<string, unknown>, signal: AbortSignal) {
    signal.throwIfAborted();
    if (isShippingTool(tool)) return shipping.dispatch(tool, input, signal);
    if (isPluginsTool(tool)) return plugins.dispatch(tool, input);
    if (isAgentPluginTool(tool)) return agentPlugins.dispatch(tool, input);
    if (tool === 'design.preview.capture') return captureDesignPreview(designId(input.id, 'app'), input, signal);
    if (typeof tool === 'string' && tool.startsWith('design.')) return design.dispatch(tool, designId(input.id, 'app'), input, signal);
    switch (tool) {
      case 'observability.status': return observability.status();
      case 'apps.list': return apps.list();
      case 'apps.delete': return trash.moveApp(input.id, 'owner', signal);
      case 'appearance.get': return appearance.get();
      case 'appearance.set': return appearance.set(input, signal);
      case 'appearance.migrate_mode': return appearance.migrateMode(input, signal);
      case 'appearance.import': return appearance.importTheme(input, signal);
      case 'appearance.remove': return appearance.remove(input, signal);
      case 'appearance.fonts': return appearance.fonts(input);
      case 'appearance.export': return appearance.exportActive();
      case 'secrets.list': return secrets.list();
      case 'secrets.save': return secrets.save(input, signal);
      case 'secrets.delete': return secrets.remove(input.id, signal);
      case 'trash.list': return trash.list(input.cursor, signal);
      case 'trash.restore': return trash.restore(input.items, signal);
      case 'trash.purge': return trash.purge(input.ids, signal);
      case 'apps.add_face': {
        const app = await apps.find(input.id);
        if (input.face !== 'mobile' && input.face !== 'web') throw new BadRequest('Choose web or mobile.');
        return projects.changeFace(app.id, input.face, signal);
      }
      case 'apps.remove_added_face': {
        const app = await apps.find(input.id);
        return projects.changeFace(app.id, 'undo', signal, revision(input.revision));
      }
      case 'apps.create': return createApp(input, input.phoneStarter === true);
      case 'apps.rename': {
        const name = string(input.name, 80).trim();
        if (!name) throw new BadRequest('Enter an app name.');
        return apps.rename(string(input.id, 36), name, signal);
      }
      case 'workspace.read': return projects.readWorkspace(string(input.id, 36), signal);
      case 'workspace.turns': return projects.listTurns(string(input.id, 36));
      case 'workspace.undo_turn': {
        const id = string(input.id, 36), turnId = designId(input.turnId, 'turn');
        const token = input.confirmationToken === undefined ? undefined : string(input.confirmationToken, 128);
        if (input.decision !== undefined && (input.decision !== 'cancel' || token === undefined)) {
          throw new BadRequest('Cancel requires the Undo confirmation token.');
        }
        const offer = token === undefined ? undefined : takeUndoOffer(token, id, turnId);
        if (input.decision === 'cancel') return { conflicts: [], needsDelete: [] };
        const result = await projects.undoTurn(id, turnId, signal, undefined, offer ? paths => {
          if (paths.length !== offer.paths.length || paths.some((path, i) => path !== offer.paths[i])) {
            throw new ToolInputError({ message: 'The files in this Undo confirmation have changed. Review the changes again.' });
          }
          return true;
        } : undefined);
        if (!result.confirmationRequired) return result;
        return { ...result, confirmationToken: offerUndo(id, turnId, result.confirmationRequired) };
      }
      case 'workspace.read_source': return projects.readSource(string(input.id, 36), signal);
      case 'workspace.check_code': {
        const id = string(input.id, 36);
        const source = await projects.readSource(id, signal);
        if (input.revision !== undefined && !sameRepairRevision(source.revision, revision(input.revision))) {
          throw new BadRequest('The project changed. Reload the current revision before checking code.');
        }
        return checkAppCode({ id, source, signal, read: projects.readSource });
      }
      case 'workspace.add_code_checks': {
        const id = string(input.id, 36);
        const output = await projects.update({ id, expectedRevision: revision(input.revision), addChecks: true, signal });
        onChanged(id);
        return output;
      }
      case 'expo.dev_build': {
        const id = string(input.id, 36);
        // Only the launched owner window can acknowledge a missing Expo receipt. The
        // delegated handler below always starts without acknowledgement.
        const acknowledged = input.acknowledged === undefined ? undefined : string(input.acknowledged, 36);
        return expoBuild.start({ id, files: (await projects.readSource(id, signal)).files, signal, acknowledged });
      }
      case 'expo.dev_build_status': return expoBuild.status({ id: string(input.id, 36), signal });
      case 'expo.dev_build_usage': {
        const id = string(input.id, 36);
        return { ...await expoBuild.review(id), hasTests: testPaths((await projects.readSource(id, signal)).files).length > 0 };
      }
      case 'workspace.backend_admin': {
        const app = await apps.find(input.id);
        const section = input.section === undefined ? 'people' : appAdminSection(input.section);
        if (!section || !hasReactWeb(app)) throw new BadRequest('Choose a React app Admin section.');
        const entry = input.entry === undefined ? undefined : string(input.entry, 200);
        if (entry !== undefined && (section !== 'content' || !/^[\w-]*$/.test(entry))) throw new BadRequest('Choose a record slug in Content.');
        const status = await appBackend.status(app.id);
        signal.throwIfAborted();
        if (status.state === 'disabled') throw new BadRequest('Enable local data before opening App Admin.');
        return { href: appAdminPath(app.id, section, true, entry) };
      }
      case 'workspace.backend_status':
      case 'workspace.backend_enable':
      case 'workspace.backend_stop': {
        const app = await apps.find(input.id);
        signal.throwIfAborted();
        if (tool === 'workspace.backend_stop') return appBackend.stop(app.id);
        if (tool === 'workspace.backend_status') return appBackend.status(app.id, true);
        if (!hasReactWeb(app)) throw new BadRequest('Local app data is available only for React web apps.');
        return appBackend.enable(app.id);
      }
      case 'workspace.board': {
        const app = await apps.find(input.id);
        if (app.platform !== 'linked') throw new BadRequest('The Board is available only in linked apps.');
        return expo.linked.board(app.id);
      }
      case 'workspace.preview': {
        const id = string(input.id, 36);
        const preview = await projects.readPreview(id, { signal });
        const phone = projects.lastPhone(id);
        return phone ? { ...preview, lastGoodPhoneRevision: phone.revision } : preview;
      }
      case 'workspace.save_file': return save(input, signal, true);
      case 'workspace.run_tests': {
        const id = string(input.id, 36);
        const windowId = string(input.windowId, 36);
        if (input.token === undefined) return appTests.review(id, signal, windowId);
        const token = string(input.token, 36);
        if (input.cancel === true) {
          appTests.cancel(token);
          return { status: 'declined', message: 'Tests cancelled.' };
        }
        return appTests.execute(id, token, signal, windowId);
      }
      case 'workspace.build':
      case 'workspace.refresh_preview': {
        const id = string(input.id, 36);
        const view = await projects.readPreview(id, { force: true, signal });
        signal.throwIfAborted();
        if (view.error) {
          onChanged(id);
          throw new ToolInputError({ message: view.error });
        }
        return view;
      }
      case 'workspace.write_files': return save(input, signal);
      case 'workspace.offline_todo': return applyStarter(string(input.id, 36), signal);
      default: throw new BadRequest('Unknown tool.');
    }
  }

  return dispatch;
}
