import { createAppDirectory } from '@jenzi/apps/server';
import { toSlug } from '@jini-ai/cms/html/site/slug';
import { phoneStarter, vueAppFiles } from '../../starter.ts';
import { checkEntry, codeCheckPatch, withCodeChecks } from '../../app-code-checks.ts';
import { addAppTestLayout, isAppTestPath } from '../../app-test-layout.ts';
import { importedOmission } from '../../asset-references.ts';
import type { WorkspaceScaffoldPort } from '../../projects.ts';
import { usedSharedPackages } from '../../shipping-packages.ts';
import { provisionLinkedStarter } from './preview.ts';

export const workspaceScaffold: WorkspaceScaffoldPort = {
  checkEntry, codeCheckPatch, importedOmission, isAppTestPath, usedSharedPackages, withCodeChecks,
  prepareStarter: files => addAppTestLayout(withCodeChecks(files)),
};

export const newPhoneStarter = () => ({ starter: workspaceScaffold.prepareStarter(phoneStarter) });

export const bindAppDirectory = (dataDir: string, invalid: (message: string) => never) => createAppDirectory(dataDir, {
  starters: {
    linked: async () => workspaceScaffold.prepareStarter(await provisionLinkedStarter()),
    vue: () => workspaceScaffold.prepareStarter(vueAppFiles),
  }, invalid, slugify: name => toSlug({ text: name }).slice(0, 100).replace(/-+$/, ''),
});
