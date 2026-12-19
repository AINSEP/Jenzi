import type { ToolRegistration } from '@jini-ai/core';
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

export function bindStorePublishing(dataDir: string, ownerId: string, fixture: StoreFixtureHost): StoreBinding {
  const apps = bindAppDirectory(dataDir, () => { throw new Error('Invalid mobile app.'); });
  const { storeVault } = bindSecrets(dataDir, apps.list);
  const host = protectedStoreBrowser(fixture);
  async function resolve(id: string) {
    const app = await apps.find(id);
    if (app.id !== id || !summaryFaces(app).mobile) throw new Error('Select a mobile app.');
    return apps.location(id);
  }
  const run = createStorePublishing({ host, ownerId, vault: storeVault, resolve });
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
  description: 'Read the current mobile app’s synthetic store key readiness. Only the owner can change it in app Secrets.',
  inputSchema: { type: 'object' as const, properties: { store: { type: 'string', enum: [...stores] } },
    required: ['store'], additionalProperties: false },
};
