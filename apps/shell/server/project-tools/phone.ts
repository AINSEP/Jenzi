import { join } from 'node:path';
import { summaryFaces, sourceLayout, type WorkspaceSource } from '../../src/shared/contracts.ts';
import type { bindAppDirectory } from '../composition/slices/apps.ts';
import { ExpoSetupRequired, type bindExpoPreview } from '../composition/slices/preview.ts';
import type { createProjects } from '../projects.ts';
import { BadRequest } from './inputs.ts';

export function createPhonePreview({ expo, apps, projects, onChanged }: {
  expo: ReturnType<typeof bindExpoPreview>;
  apps: ReturnType<typeof bindAppDirectory>;
  projects: ReturnType<typeof createProjects>;
  onChanged: (id: string) => void;
}) {
  async function openPhonePreview(id: string, signal: AbortSignal, send: (url: string, revision: string, notice?: string) => void, lastGood?: string) {
    let source: WorkspaceSource | undefined;
    await expo.phone.open({ id, signal, send(url, notice) {
      // Metro publishes only after both native bundles have compiled.
      if (!source) throw new BadRequest('No phone source was staged.');
      if (!lastGood) projects.rememberPhone(id, source.revision.revisionId, source.files);
      send(url, lastGood ?? source.revision.revisionId, notice);
      onChanged(id);
    }, async prepare(signal) {
      const app = await apps.summary(id);
      if (!summaryFaces(app).mobile) throw new BadRequest('This app does not use Expo.');
      source = await projects.readSource(id, signal);
      const previous = lastGood && projects.lastPhone(id);
      if (lastGood && (!previous || lastGood !== previous.revision)) throw new BadRequest('That checked phone version is no longer available.');
      const files = previous ? previous.files : source.files;
      if (app.platform !== 'linked' && !await expo.installed()) throw new ExpoSetupRequired();
      const linked = app.platform === 'linked' ? await expo.linked.phone(id, files) : undefined;
      return { app, files, linked, revision: lastGood ?? source.revision.revisionId, layout: sourceLayout(Object.keys(files)),
        appModules: join(apps.location(id), 'deps', 'node_modules') };
    } }).catch(error => {
      if (source && !lastGood && !signal.aborted) {
        projects.rememberBuildFailure(id, source.revision.revisionId, error, 'mobile');
        onChanged(id);
      }
      throw error;
    });
  }

  function lastGoodPhone(id: string) {
    const failed = projects.lastBuild(id, 'mobile');
    const previous = projects.lastPhone(id);
    return failed && !failed.ok && previous && previous.revision !== failed.revision ? previous.revision : undefined;
  }

  return { openPhonePreview, lastGoodPhone };
}
