import { appFaces } from '../../src/shared/contracts.ts';
import { phoneCaptureHtml, type bindExpoPreview } from '../composition/slices/preview.ts';
import type { DesignTools } from '../composition/slices/trash.ts';
import { sameRepairRevision } from '../preview-repair.ts';
import type { createProjects } from '../projects.ts';
import { BadRequest, string } from './inputs.ts';
import { asksToStay } from './navigation.ts';
import type { AgentToolScope } from './scope.ts';

export function createDesignCapture({ projects, expo, design }: {
  projects: ReturnType<typeof createProjects>;
  expo: ReturnType<typeof bindExpoPreview>;
  design: DesignTools;
}) {
  /** Bind the shot to trusted workspace state, never a model-provided URL, revision or window. */
  async function captureDesignPreview(id: string, input: Record<string, unknown>, signal: AbortSignal, scope?: AgentToolScope) {
    if (scope && !scope.windowId) throw new BadRequest('Use the chat in this app’s desktop window to capture Preview.');
    if (input.face !== undefined && input.face !== 'web' && input.face !== 'phone') throw new BadRequest('Choose web or phone.');
    const screen = input.screen === undefined ? undefined : string(input.screen, 64);
    if (screen !== undefined && !/^[a-zA-Z0-9_-]{1,64}$/.test(screen)) throw new BadRequest('Use an app screen ID, never a URL.');
    const source = await projects.readSource(id, signal);
    if (scope?.workspace && !sameRepairRevision(source.revision, scope.workspace.snapshot.revision)) {
      throw new BadRequest('The source changed. Use workspace.read before capturing it.');
    }
    const phone = input.face === 'phone';
    if (!appFaces(source.platform, source.files)[phone ? 'mobile' : 'web']) throw new BadRequest('This app has no such face.');
    if (!phone && asksToStay(scope?.userMessage ?? '') && scope?.pageContext?.tab !== 'preview') {
      throw new BadRequest('Capture requires opening Preview. The owner asked to stay on this page.');
    }
    const phoneHtml = phone ? await phoneCaptureHtml(expo, source.files, screen) : undefined;
    signal.throwIfAborted();
    return design.dispatch('design.preview.capture', id, input, signal, scope?.designTurn, {
      windowId: scope?.windowId, revision: source.revision.revisionId, phoneHtml, screen,
      current: async () => sameRepairRevision((await projects.readSource(id, signal)).revision, source.revision),
    });
  }

  return captureDesignPreview;
}

export type CaptureDesignPreview = ReturnType<typeof createDesignCapture>;
