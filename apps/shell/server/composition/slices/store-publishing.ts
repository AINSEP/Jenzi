import { createStorePublishing, type StoreFixture } from '@jenzi/store-publishing/server';
import { summaryFaces } from '../../../src/shared/contracts.ts';
import { bindAppDirectory } from './apps.ts';
import { bindSecrets } from './secrets.ts';
import { protectedStoreBrowser } from '../../ainsep-bridge.ts';

export type StoreFixtureHost = StoreFixture & { origin: string };

export function bindStorePublishing(dataDir: string, ownerId: string, fixture: StoreFixtureHost) {
  const apps = bindAppDirectory(dataDir, () => { throw new Error('Invalid mobile app.'); });
  const { storeVault } = bindSecrets(dataDir, apps.list);
  const host = protectedStoreBrowser(fixture);
  return createStorePublishing({ host, ownerId, vault: storeVault, async resolve(id) {
    const app = await apps.find(id);
    if (app.id !== id || !summaryFaces(app).mobile) throw new Error('Select a mobile app.');
    return apps.location(id);
  } });
}
