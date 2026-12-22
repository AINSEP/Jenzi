import { randomUUID } from 'node:crypto';
import { defaultCredentialForProvider } from '@jini-ai/devops/deploy/react/rules';
import { secretSaveErrors, wellKnownSecrets, type SecretField, type SecretMetadata, type WellKnownKey } from '../shared.ts';
import { credentialFile, fail, type Row, type ShippingCredential, type CloudflareCredential } from './vault.ts';
import { shareWithAllApps } from './share.ts';

export type { SecretMetadata, WellKnownKey } from '../shared.ts';
export type { ShippingCredential } from './vault.ts';
export { wellKnownSecrets } from '../shared.ts';

type StoreBinding = {
  appId: string; store: 'google-play-publishing' | 'apple-app-store-publishing';
  accountRef: 'fixture-play' | 'fixture-apple'; purpose: 'fixture-eas-submit';
};
type Selection = { appId?: string; name: string; field?: string };
const reserved = (name: string) => name.startsWith('jenzi.store.') || name.startsWith('jenzi.shipping.');
const metadata = ({ id, name, appId }: Row): SecretMetadata => ({ id, name, appId });
const validName = (name: unknown): name is string => typeof name === 'string' && /^[\w.-]{1,80}$/.test(name);
const validValue = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim()) && value.length <= 16_384;

function parseFields(input: unknown): SecretField[] {
  if (!Array.isArray(input) || input.length > 32) return fail('Enter up to 32 additional values.');
  const names = new Set<string>();
  return input.map(field => {
    if (!validName(field?.name) || !validValue(field.value) || names.has(field.name)) {
      return fail('Use unique field names and nonempty values of up to 16,384 characters.');
    }
    names.add(field.name);
    return { name: field.name, value: field.value };
  });
}

// Each app may override a global entry. Choose a whole set first, never mix fields from different scopes.
function selected(rows: Row[], name: string, appId?: string) {
  const credentials = rows.filter(row => !row.shipping && row.name === name && (!row.appId || row.appId === appId))
    .map(row => ({ providerId: row.name, isDefault: row.appId === appId, row }));
  return defaultCredentialForProvider({ credentials, providerId: name })?.row;
}
// Pages may use the GitHub token, but an app's own token of either name comes before any all-apps one.
function lookup(rows: Row[], name: string, appId?: string) {
  if (name !== 'GITHUB_PAGES_TOKEN') return selected(rows, name, appId);
  const own = rows.filter(row => appId && row.appId === appId);
  return selected(own, name, appId) ?? selected(own, 'GITHUB_TOKEN', appId)
    ?? selected(rows, name) ?? selected(rows, 'GITHUB_TOKEN');
}

/** No route or agent registration can return a plaintext value. Only a server-side consumer can open it. */
export function createSecrets(dataDir: string, { listProjectIds, isId }: {
  listProjectIds: () => Promise<readonly string[]>; isId: (value: unknown) => value is string;
}) {
  const { read, mutate, seal, open } = credentialFile(dataDir, isId);
  const requireId = (value: unknown, label: 'secret' | 'app') => isId(value) ? value : fail('Invalid ' + label + ' ID.');
  const active = async () => new Set(await listProjectIds());
  const available = async (appId: string) => isId(appId) && (await active()).has(appId);
  async function list() {
    const [rows, ids] = await Promise.all([read(), active()]);
    const listed = rows.filter(row => !row.appId || ids.has(row.appId));
    // A Cloudflare connection keeps its token's ID: the page warns before an action that changes it.
    const connected = new Set(listed.map(row => row.secretId));
    return listed.filter(row => !row.shipping && !reserved(row.name))
      .map(row => connected.has(row.id) ? { ...metadata(row), cloudflare: true as const } : metadata(row));
  }
  async function share(input: Record<string, unknown>, signal: AbortSignal) {
    const key = requireId(input.id, 'secret');
    return mutate(signal, async rows => {
      const index = rows.findIndex(row => row.id === key);
      const row = rows[index];
      if (!row?.appId || row.shipping || reserved(row.name) || !(await available(row.appId))) return fail('Secret not found.');
      return metadata(await shareWithAllApps(rows, { index, replaceId: input.replaceId }, { open, seal }));
    });
  }
  async function save(input: Record<string, unknown>, signal: AbortSignal) {
    if (input.useForAllApps === true) return share(input, signal);
    const value = input.value;
    if (!validValue(value)) return fail(secretSaveErrors.value);
    const replace = input.id === undefined ? undefined : requireId(input.id, 'secret');
    return mutate(signal, async rows => {
      const index = replace === undefined ? -1 : rows.findIndex(row => row.id === replace);
      const prior = rows[index];
      if (replace && !prior) return fail('Secret not found. Reload the list and try again.');
      if (prior && ((input.name !== undefined && input.name !== prior.name) ||
          (input.appId !== undefined && input.appId !== prior.appId))) return fail('The secret scope changed.');
      const name = prior?.name ?? input.name;
      if (!validName(name) || reserved(name) || prior?.shipping) return fail(secretSaveErrors.name);
      const appId = prior ? prior.appId : input.appId === undefined ? undefined : requireId(input.appId, 'app');
      if (appId && !(await available(appId))) return fail(secretSaveErrors.appId);
      if (!prior && rows.some(row => row.name === name && row.appId === appId)) return fail(secretSaveErrors.duplicate);
      const fields = input.fields !== undefined ? parseFields(input.fields) : prior ? (await open(prior)).fields : [];
      const next = await seal({ id: randomUUID(), name, appId }, value, fields);
      rows[index < 0 ? rows.length : index] = next;
      return metadata(next);
    });
  }
  async function remove(id: unknown, signal: AbortSignal) {
    const key = requireId(id, 'secret');
    return mutate(signal, async rows => {
      const index = rows.findIndex(row => row.id === key);
      const row = rows[index];
      if (!row || row.shipping || reserved(row.name) || (row.appId && !(await available(row.appId)))) return fail('Secret not found.');
      rows.splice(index, 1);
      return {};
    });
  }
  async function clearProject(appId: string) {
    requireId(appId, 'app');
    return mutate(new AbortController().signal, rows => {
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i].appId === appId) rows.splice(i, 1);
    });
  }
  async function resolveForTool({ name, appId, field }: Selection) {
    if (!validName(name) || reserved(name) || (appId !== undefined && !(await available(appId)))) return undefined;
    const row = lookup(await read(), name, appId);
    if (!row) return undefined;
    const payload = await open(row);
    const value = field === undefined ? payload.value : payload.fields.find(candidate => candidate.name === field)?.value;
    return value === undefined ? undefined : { value, id: row.id };
  }
  const openForTool = async (input: Selection) => (await resolveForTool(input))?.value;
  const openWellKnown = (key: WellKnownKey, appId?: string) => openForTool({ appId, name: wellKnownSecrets.find(entry => entry.key === key)!.name });
  async function findForRemoval(value: unknown) {
    const id = requireId(value, 'secret');
    return (await list()).find(row => row.id === id);
  }

  async function shippingRows(appId: string) {
    if (!(await available(appId))) return [];
    return (await read()).flatMap(row => row.appId === appId && row.shipping && row.shipping.providerId !== 'cloudflare-pages'
      ? [{ ...row.shipping, id: row.id }] : []);
  }
  async function saveShipping(appId: string, id: string | undefined, secretId: string, shipping: ShippingCredential, signal: AbortSignal) {
    return mutate(signal, async rows => {
      const index = rows.findIndex(row => row.appId === appId && row.shipping?.providerId === shipping.providerId);
      const key = shipping.providerId === 'github' ? 'GITHUB_TOKEN' : 'GITHUB_PAGES_TOKEN';
      if (!(await available(appId)) || rows[index]?.id !== id || lookup(rows, key, appId)?.id !== secretId) {
        return fail('The saved connection changed. Reopen Secrets and try again.');
      }
      if (rows.some(row => row.appId === appId && row.shipping && row.shipping.providerId !== 'cloudflare-pages'
          && row.shipping.providerId !== shipping.providerId && row.shipping.repository === shipping.repository)) {
        return fail('Source and Pages need separate repositories.');
      }
      const next = { id: id ?? randomUUID(), appId, name: 'jenzi.shipping.' + shipping.providerId, shipping };
      rows[index < 0 ? rows.length : index] = await seal(next, 'configured');
      return { ...shipping, id: next.id };
    });
  }
  async function openShipping(appId: string, id: string, providerId: ShippingCredential['providerId']) {
    const row = (await read()).find(row => row.appId === appId && row.id === id && row.shipping?.providerId === providerId);
    if (!row?.shipping || row.shipping.providerId === 'cloudflare-pages' || !(await available(appId))) return undefined;
    await open(row);
    return { ...row.shipping, id: row.id };
  }
  async function saveCloudflare(appId: string, secretId: string, input: { accountId: string; project: string; revision: number }, signal: AbortSignal) {
    return mutate(signal, async rows => {
      const index = rows.findIndex(row => row.appId === appId && row.shipping?.providerId === 'cloudflare-pages');
      const prior = rows[index]?.shipping;
      const revision = prior?.providerId === 'cloudflare-pages' ? prior.revision : 0;
      if (!(await available(appId)) || input.revision !== revision || selected(rows, 'CLOUDFLARE_API_TOKEN', appId)?.id !== secretId) {
        return fail('The Cloudflare connection changed. Reload Secrets.');
      }
      const shipping: CloudflareCredential = { providerId: 'cloudflare-pages', purpose: 'public-web',
        accountId: input.accountId, project: input.project, revision: revision + 1 };
      const next = { id: rows[index]?.id ?? randomUUID(), appId, name: 'jenzi.shipping.cloudflare-pages', shipping, secretId };
      rows[index < 0 ? rows.length : index] = await seal(next, 'configured');
      return { ...shipping, id: next.id };
    });
  }
  async function cloudflareConnection(appId: string) {
    const row = (await read()).find(row => row.appId === appId && row.shipping?.providerId === 'cloudflare-pages');
    if (row?.shipping?.providerId === 'cloudflare-pages' && await available(appId)) return { ...row.shipping, id: row.id };
  }
  async function openCloudflare(appId: string, id: string, revision: number) {
    const row = (await read()).find(row => row.appId === appId && row.id === id);
    if (row?.shipping?.providerId !== 'cloudflare-pages' || row.shipping.purpose !== 'public-web'
      || row.shipping.revision !== revision || !(await available(appId))) return undefined;
    await open(row);
    const token = await resolveForTool({ appId, name: 'CLOUDFLARE_API_TOKEN' });
    if (!token || token.id !== row.secretId) return undefined;
    return { token: token.value.trim(), accountId: row.shipping.accountId, project: row.shipping.project };
  }
  // A fresh UUID doubles as the rotation revision. All scope fields are authenticated through the slot name and app ID.
  async function storeSlot(scope: StoreBinding) {
    const { appId, store, accountRef, purpose } = scope;
    const valid = (store === 'google-play-publishing' && accountRef === 'fixture-play') ||
      (store === 'apple-app-store-publishing' && accountRef === 'fixture-apple');
    if (!valid || purpose !== 'fixture-eas-submit' || !isId(appId) || !(await active()).has(appId)) return fail('Invalid store connection.');
    const name = ['jenzi.store', store, accountRef, purpose].join('.');
    return { appId, name, matches: (row: Row) => row.appId === appId && row.name === name && !row.shipping };
  }
  const storeVault = {
    async revision(scope: StoreBinding) {
      const { matches } = await storeSlot(scope);
      return (await read()).find(matches)?.id ?? null;
    },
    async replace(scope: StoreBinding, revision: string | null, value: string | null, signal: AbortSignal) {
      return mutate(signal, async rows => {
        const { appId, name, matches } = await storeSlot(scope);
        const index = rows.findIndex(matches);
        if ((rows[index]?.id ?? null) !== revision) return fail('Store connection changed.');
        if (value === null) {
          if (index >= 0) rows.splice(index, 1);
          return null;
        }
        if (typeof value !== 'string' || !value.trim() || value.length > 16_384) return fail('Invalid store key.');
        const next = { id: randomUUID(), appId, name };
        rows[index < 0 ? rows.length : index] = await seal(next, value);
        return next.id;
      });
    },
    async open(scope: StoreBinding, revision: string) {
      const { matches } = await storeSlot(scope);
      const row = (await read()).find(matches);
      if (!row || row.id !== revision) return fail('Store connection changed.');
      return (await open(row)).value;
    },
  };
  return { list, save, remove, findForRemoval, clearProject, resolveForTool, openForTool, openWellKnown, shippingRows, saveShipping,
    openShipping, storeVault, saveCloudflare, openCloudflare, cloudflareConnection };
}
