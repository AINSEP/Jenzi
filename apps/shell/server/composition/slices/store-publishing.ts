import type { ToolRegistration } from '@jini-ai/core';
import type { ErrorReporter } from '@jini-ai/core/errors/reporter';
import { stores } from '@jenzi/store-publishing';
import { createStorePublishing, credentials, type StoreFixture } from '@jenzi/store-publishing/server';
import { summaryFaces } from '../../../src/shared/contracts.ts';
import { bindAppDirectory } from './apps.ts';
import { bindSecrets } from './secrets.ts';
import { protectedStoreBrowser } from '../../ainsep-bridge.ts';

export type StoreFixtureHost = StoreFixture & { origin: string };

type WorkspaceScope = (input: { runId: string }) => { workspace?: { id: string } } | null;
type StoreBinding = {
  run: ReturnType<typeof createStorePublishing>;
  registration(scopeOf: WorkspaceScope, principalId: string): ToolRegistration;
};

export function bindStorePublishing(dataDir: string, ownerId: string, fixture: StoreFixtureHost, reporter: Pick<ErrorReporter, 'record'>): StoreBinding {
  const apps = bindAppDirectory(dataDir, () => { throw new Error('Invalid mobile app.'); });
  const { storeVault } = bindSecrets(dataDir, apps.list);
  const host = protectedStoreBrowser(fixture);
  async function resolve(id: string) {
    const app = await apps.find(id);
    if (app.id !== id || !summaryFaces(app).mobile) throw new Error('Select a mobile app.');
    return apps.location(id);
  }
  const run = createStorePublishing({ host, ownerId, vault: storeVault, resolve, reporter });
  function registration(scopeOf: WorkspaceScope, principalId: string): ToolRegistration {
    const { name, ...descriptor } = storeReadiness;
    return {
      descriptor: { id: name, ...descriptor, readOnly: true, requiresConfirmation: false },
      policy: { authorize: ({ principal, run }) => principal.id === principalId && scopeOf({ runId: run.id })?.workspace ? 'allow' : 'deny' },
      async handler({ input, principal, run, signal }) {
        signal.throwIfAborted();
        const appId = scopeOf({ runId: run.id })?.workspace?.id;
        const store = stores.find(id => id === (input as { store?: unknown })?.store);
        if (!appId || !store || principal.id !== principalId) throw new Error('Choose a mobile store fixture.');
        await resolve(appId);
        return credentials(storeVault, { appId, store }).status();
      },
    };
  }
  return { run, registration };
}

export const storeReadiness = {
  name: 'store.fixture_status', sideEffects: 'none' as const,
  description:
    'Check whether synthetic app-store publishing keys are configured for the current mobile app.\n' +
    'Use when: verifying whether the active mobile app has store fixture credentials ready before store publishing.\n' +
    'Don\'t use when: listing general global or project secrets — use secrets.list instead; checking an Expo cloud APK build — use expo.dev_build_status instead; checking web publishing connections — use shipping.connections instead.\n' +
    'Arguments: store (required string matching one of the configured store fixture identifiers).\n' +
    'Returns: Readiness status metadata from the store vault for this app and store. Never returns key values.\n' +
    'Side effects: None; read-only. Only the owner can add or change store keys on the app\'s Secrets page.\n' +
    'Fails when: store is invalid or the active app has no mobile face (Error).\n' +
    'Keywords: store readiness, app store keys, mobile release status. Example requests: "Are my app store credentials ready for this mobile app?"; "Check whether the store publishing key is set up".',
  inputSchema: { type: 'object' as const, properties: { store: { type: 'string', enum: [...stores] } },
    required: ['store'], additionalProperties: false },
};
