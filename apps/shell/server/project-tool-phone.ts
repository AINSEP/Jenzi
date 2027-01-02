import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { join } from 'node:path';
import { appFaces, sourceLayout, summaryFaces, type WorkspaceSource } from '../src/shared/contracts.ts';
import type { bindAppDirectory } from './composition/slices/apps.ts';
import { ExpoSetupRequired, type bindExpoPreview } from './composition/slices/preview.ts';
import { BadRequest, string } from './project-tool-catalog.ts';
import type { AgentToolScope, WorkspaceScope } from './project-tools.ts';
import type { createProjects } from './projects.ts';
import { previewPackages } from './shipping-packages.ts';

type ProjectPhoneContext = {
  apps: Pick<ReturnType<typeof bindAppDirectory>, 'location' | 'summary'>;
  expo: Pick<ReturnType<typeof bindExpoPreview>, 'phone' | 'installed' | 'linked' | 'sharedPackages'>;
  projects: Pick<ReturnType<typeof createProjects>, 'readSource' | 'readOutputSource' | 'rememberPhone' | 'rememberBuildFailure' | 'lastPhone'>;
  onChanged: (id: string) => void;
  isTest: (path: string) => boolean;
  reporter?: Pick<ErrorReporter, 'record'>;
};

export function bindProjectPhone({ apps, expo, projects, onChanged, isTest, reporter }: ProjectPhoneContext) {
  const phoneFailed = (error: unknown, step: string) =>
    reporter?.record({ error: new Error('A phone request failed.', { cause: error }), step, operation: 'jenzi.preview' });
  // Use the same session and redacted device snapshots as the panel. No URL or device address comes from the agent.
  function phoneSnapshot(id: string) {
    const sessionId = expo.phone.sessionId(id);
    const runtime = sessionId && expo.phone.runtime(id, sessionId);
    if (sessionId && runtime) return { sessionId, devices: runtime.snapshot().devices };
  }

  function phoneWindow(scope: AgentToolScope, id: string) {
    if (!scope.windowId || scope.workspace?.id !== id) {
      throw new BadRequest('Use the chat in this app’s Jenzi window to control its phone preview.');
    }
    return scope.windowId;
  }

  async function capturePhone(id: string, sessionId: string, target: unknown, signal: AbortSignal, currentWindow: () => boolean) {
    const runtime = expo.phone.runtime(id, sessionId);
    const devices = runtime?.snapshot().devices ?? phoneSnapshot(id)?.devices ?? [];
    if (!devices.length) throw new BadRequest('No phone is connected. Open this app’s Preview tab, connect a phone, and try again.');
    if (!runtime) throw new BadRequest('The phone session changed. Read workspace.phone_logs again.');
    const connected = () => runtime.snapshot().devices.some(device => device.id === target);
    if (!connected()) throw new BadRequest('Select a connected phone from workspace.phone_logs and try again.');

    const requireConnection = () => {
      signal.throwIfAborted();
      if (!currentWindow()) throw new BadRequest('Use the chat in this app’s Jenzi window to capture its phone preview.');
      if (expo.phone.runtime(id, sessionId) !== runtime || !connected()) {
        throw new BadRequest('The phone disconnected during capture. Reconnect it from Preview and try again.');
      }
    };
    const result = await runtime.control('capture', target, signal).catch((error: unknown) => {
      requireConnection();
      phoneFailed(error, 'Capture the phone screen');
      throw new BadRequest('Could not capture the phone. Check the connection in Preview and try again.');
    });
    requireConnection();
    if (!result.screenshot) throw new BadRequest('Capture unavailable. Reconnect from Preview or attach a screenshot manually.');
    // Jini forwards typed MCP content to the model without turning the screenshot into chat text.
    return { content: [{ type: 'image', mimeType: 'image/png', data: result.screenshot }] };
  }

  async function controlPhone(scope: AgentToolScope, workspace: WorkspaceScope, args: Record<string, unknown>, signal: AbortSignal) {
    const { id } = workspace;
    if (!appFaces(workspace.snapshot.platform, workspace.snapshot.files).mobile) throw new BadRequest('This app does not use Expo.');
    const windowId = phoneWindow(scope, id);
    const { action, target } = args;
    const sessionId = string(args.sessionId, 36);
    if (action === 'capture') return capturePhone(id, sessionId, target, signal, () => phoneWindow(scope, id) === windowId);
    const runtime = expo.phone.runtime(id, sessionId);
    if (!runtime) throw new BadRequest('The phone session changed. Read workspace.phone_logs again.');
    const individual = action === 'openDebugger';
    const connected = () => runtime.snapshot().devices.some(device => device.id === target);
    if (individual ? !connected() : target !== undefined) {
      throw new BadRequest('Select a connected device for capture or debugging. Omit target for Expo broadcasts.');
    }
    await runtime.control(action, target, signal).catch((error: unknown) => {
      signal.throwIfAborted();
      phoneFailed(error, 'Control phone preview');
      throw new BadRequest('Could not reach the phone. Check the connection in Expo Go.');
    });
    signal.throwIfAborted();
    if (phoneWindow(scope, id) !== windowId || expo.phone.runtime(id, sessionId) !== runtime || (individual && !connected())) {
      throw new BadRequest('The connected phone changed. Read workspace.phone_logs again.');
    }
    return { sent: true, action };
  }

  async function phoneConflict(id: string) {
    const other = expo.phone.otherShare(id);
    if (!other) return;
    const { name } = await apps.summary(other.id);
    if (expo.phone.sessionId(other.id) !== other.sessionId) return;
    return { ...other, name, message: 'The phone preview is in use by “' + name + '”. Ask the owner to stop it in Preview before switching apps.' };
  }

  async function requestPhoneShare(scope: AgentToolScope, workspace: WorkspaceScope, action: 'start' | 'restart', signal: AbortSignal) {
    const { id, snapshot: { revision } } = workspace;
    const windowId = phoneWindow(scope, id);
    const sessionId = expo.phone.sessionId(id);
    const source = await projects.readSource(id, signal);
    signal.throwIfAborted();
    if (phoneWindow(scope, id) !== windowId || expo.phone.sessionId(id) !== sessionId ||
      source.revision.revisionId !== revision.revisionId || source.revision.generation !== revision.generation) {
      throw new BadRequest('The app or phone session changed. Check the current revision and try again.');
    }
    // The owner stream alone receives the URL. The tool waits for verified readiness, not Metro exit.
    await openPhonePreview(id, signal, () => {}, undefined, { assistant: { action, source } });
    return { status: expo.phone.status(id) };
  }

  async function openPhonePreview(id: string, signal: AbortSignal, send: (url: string, revision: string, notice?: string) => void,
    lastGood?: string, { assistant, session, clearSession, update }: { assistant?: { action: 'start' | 'restart'; source: WorkspaceSource };
      session?: number; clearSession?: string; update?: Parameters<typeof expo.phone.open>[0]['update'] } = {}) {
    let source: Awaited<ReturnType<typeof projects.readOutputSource>> | undefined;
    const joinShare = !assistant && !lastGood && !clearSession ? { session, send } : undefined;
    const onEnd = assistant ? () => onChanged(id) : undefined;
    await expo.phone.open({ id, signal, assistant: assistant?.action, clearSession, joinShare, onEnd, update,
      // An owner who opened a previous working version deliberately pinned that revision.
      onChecked: lastGood ? undefined : (revision, files, assetBytes) => {
        projects.rememberPhone(id, revision, files, assetBytes);
        onChanged(id);
      },
      onFailure(revision, error) {
        projects.rememberBuildFailure(id, revision, error, 'mobile');
        onChanged(id);
      },
      send(url, notice) {
        // Metro publishes only after both native bundles have compiled.
        if (!source) throw new BadRequest('No phone source was staged.');
        if (!lastGood) projects.rememberPhone(id, source.revision.revisionId, source.files, source.assetBytes);
        send(url, lastGood ?? source.revision.revisionId, notice);
        onChanged(id);
      },
      async prepare(signal, refresh) {
        const app = await apps.summary(id);
        if (!summaryFaces(app).mobile) throw new BadRequest('This app does not use Expo.');
        source = await projects.readOutputSource(id, signal);
        if (!refresh && assistant && source.revision.revisionId !== assistant.source.revision.revisionId) {
          throw new BadRequest('The app changed. Check the current revision and try again.');
        }
        const previous = lastGood && projects.lastPhone(id);
        if (lastGood && (!previous || lastGood !== previous.revision)) throw new BadRequest('That checked phone version is no longer available.');
        const files = previous ? previous.files : source.files;
        if (!refresh && app.platform !== 'linked' && !await expo.installed()) throw new ExpoSetupRequired();
        const linked = app.platform === 'linked' ? await expo.linked.phone(id, files) : undefined;
        const appModules = join(apps.location(id), 'deps', 'node_modules');
        const packages = await previewPackages({ platform: app.platform, files }, [appModules, ...linked ? [linked.modules] : []],
          await expo.sharedPackages([]), isTest);
        return { app, files, linked, assetBytes: previous ? previous.assetBytes : source.assetBytes, revision: lastGood ?? source.revision.revisionId, layout: sourceLayout(Object.keys(files)),
          appModules, packages };
      },
    }).catch(error => {
      if (source && !lastGood && !signal.aborted) {
        projects.rememberBuildFailure(id, source.revision.revisionId, error, 'mobile');
        onChanged(id);
      }
      throw error;
    });
  }

  return { phoneSnapshot, phoneWindow, controlPhone, phoneConflict, requestPhoneShare, openPhonePreview };
}
