import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import type { SealedSecret } from '@jini-ai/core/contracts/vault';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { AesGcmSecretSealer, EnvOrFileKeyring } from '@jini-ai/platform/secrets';
import { wellKnownSecrets, type SecretMetadata, type WellKnownKey } from '../shared.ts';

export type { SecretMetadata, WellKnownKey } from '../shared.ts';
export { wellKnownSecrets } from '../shared.ts';

export type ShippingCredential = {
  providerId: 'github' | 'github-pages'; repository: string; account: string; savedAt: string;
};
type CloudflareCredential = { providerId: 'cloudflare-pages'; accountId: string; project: string;
  purpose: 'public-web'; revision: number };
type ShipSlot = ShippingCredential | CloudflareCredential;
type Row = SecretMetadata & { sealed: SealedSecret; shipping?: ShipSlot };
const slots = { github: 'jenzi.shipping.github', 'github-pages': 'jenzi.shipping.github-pages' } as const;

type StoreBinding = {
  appId: string; store: 'google-play-publishing' | 'apple-app-store-publishing';
  accountRef: 'fixture-play' | 'fixture-apple'; purpose: 'fixture-eas-submit';
};
const reserved = (name: string) => name.startsWith('jenzi.store.');
const metadata = ({ id, name, appId }: Row): SecretMetadata => ({ id, name, appId });
const fail = (message: string): never => { throw new ToolInputError({ message }); };
const aad = ({ id, name, appId, shipping }: SecretMetadata & { shipping?: ShipSlot }) =>
  JSON.stringify(['jenzi-secret-v1', id, appId ?? null, name, ...(shipping?.providerId === 'cloudflare-pages'
    ? [shipping.providerId, shipping.accountId, shipping.project, shipping.purpose, shipping.revision]
    : shipping ? [shipping.providerId, shipping.repository, shipping.account] : [])]);

/** No route or agent registration can return a plaintext value. Only a server-side consumer can open it. */
export function createSecrets(dataDir: string, { listProjectIds, isId }: {
  listProjectIds: () => Promise<readonly string[]>; isId: (value: unknown) => value is string;
}) {
  const filePath = join(dataDir, 'secrets.json');
  const keyFilePath = join(dataDir, '.jenzi-secrets-key');
  const keyring = new EnvOrFileKeyring({ env: { read: ({ name }) => process.env[name] }, envVarName: 'JENZI_SECRETS_KEY',
    keyFilePath, hkdfSalt: 'jenzi-secrets-v1', allowFileFallback: true, allowFileAutoGenerate: true });
  const sealer = new AesGcmSecretSealer({ keyring });
  async function checkFile(path: string) {
    const entry = await lstat(path).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; });
    if (entry && !entry.isFile()) fail('Jenzi could not open the secret store.');
  }
  async function read(): Promise<Row[]> {
    await checkFile(filePath);
    const text = await readFile(filePath, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code !== 'ENOENT') throw error;
      return '[]';
    });
    try { return JSON.parse(text); } catch { return fail('Jenzi could not open the secret store.'); }
  }
  async function mutate<T>(signal: AbortSignal, change: (rows: Row[]) => Promise<T> | T) {
    await mkdir(dataDir, { recursive: true, mode: 0o700 });
    return withFileLock({ lockPath: filePath + '.lock', async run() {
      signal.throwIfAborted();
      const rows = await read();
      const result = await change(rows);
      signal.throwIfAborted();
      await writeJsonFileAtomicAsync({ filePath, data: rows }, { mode: 0o600 });
      return result;
    } });
  }
  const requireId = (value: unknown, label: 'secret' | 'app') => isId(value) ? value : fail('Invalid ' + label + ' ID.');
  const active = async () => new Set(await listProjectIds());
  async function list() {
    const [rows, ids] = await Promise.all([read(), active()]);
    return rows.filter(row => !row.appId || ids.has(row.appId)).filter(row => !row.shipping && !reserved(row.name)).map(metadata);
  }
  async function save(input: Record<string, unknown>, signal: AbortSignal, shipping?: ShipSlot) {
    const value = input.value;
    if (typeof value !== 'string' || !value.trim() || value.length > 16_384) return fail('Enter a secret value of up to 16,384 characters.');
    const replace = input.id === undefined ? undefined : requireId(input.id, 'secret');
    return mutate(signal, async (rows) => {
      const index = replace === undefined ? -1 : rows.findIndex(row => row.id === replace);
      const prior = index < 0 ? undefined : rows[index];
      if (replace && !prior) return fail('Secret not found. Reload the list and try again.');
      if (shipping && replace && (!prior?.shipping || prior.appId !== input.appId || prior.shipping.providerId !== shipping.providerId)) return fail('The selected Ship connection changed.');
      if ((prior && reserved(prior.name)) || (typeof input.name === 'string' && reserved(input.name))) return fail('Manage this credential in Ship.');
      if (prior?.shipping && !shipping) return fail('Manage this credential in Ship.');
      const name = prior?.name ?? input.name;
      if (typeof name === 'string' && name.startsWith('jenzi.shipping.') && !shipping) return fail('Manage this credential in Ship.');
      if (typeof name !== 'string' || !/^[\w.-]{1,80}$/.test(name)) return fail('Use 1–80 letters, numbers, dots, hyphens or underscores for the secret name.');
      const appId = prior ? prior.appId : input.appId === undefined ? undefined : requireId(input.appId, 'app');
      if (appId && !(await active()).has(appId)) return fail('Project not found.');
      if (!prior && rows.some(row => row.name === name && row.appId === appId)) return fail('That secret already exists in this scope. Use Replace.');
      if (shipping?.providerId === 'cloudflare-pages') {
        const previous = prior?.shipping?.providerId === 'cloudflare-pages' ? prior.shipping.revision : 0;
        if (shipping.revision !== previous + 1) return fail('The Cloudflare connection changed. Reload Ship.');
      } else if (shipping && rows.some(row => row.appId === appId && row.shipping?.providerId !== 'cloudflare-pages'
          && row.shipping?.providerId !== shipping.providerId
          && row.shipping?.repository === shipping.repository)) return fail('Source and Pages need separate repositories.');
      // Generic secrets get a fresh ID so an outstanding delete cannot remove a replacement.
      // Ship slots are not generic delete targets. Tovu's provider hook updates by their stable ID.
      const next = { id: (shipping && prior?.id) || randomUUID(), name, appId, ...(shipping ? { shipping } : {}) };
      try {
        await checkFile(keyFilePath);
        const sealed = await sealer.seal({ plaintext: value, key: await keyring.activeKey({}), aad: aad(next) });
        if (index < 0) rows.push({ ...next, sealed });
        else rows[index] = { ...next, sealed };
      } catch {
        return fail('Jenzi could not encrypt the secret.');
      }
      return next;
    });
  }
  async function remove(id: unknown, signal: AbortSignal) {
    const key = requireId(id, 'secret');
    return mutate(signal, async rows => {
      const index = rows.findIndex(row => row.id === key);
      const row = rows[index];
      if (index < 0 || (row.appId && !(await active()).has(row.appId))) return fail('Secret not found.');
      if (row.shipping || reserved(row.name)) return fail('Manage this credential in Ship.');
      rows.splice(index, 1);
      return {};
    });
  }
  async function clearProject(appId: string) {
    if (!(await read()).some(row => row.appId === appId)) return;
    return mutate(new AbortController().signal, rows => {
      for (let i = rows.length - 1; i >= 0; i--) if (rows[i].appId === appId) rows.splice(i, 1);
    });
  }
  async function shippingRows(appId: string) {
    return (await read()).flatMap(row => row.appId === appId && row.shipping && row.shipping.providerId !== 'cloudflare-pages'
      ? [{ ...row.shipping, id: row.id }] : []);
  }
  async function saveShipping(appId: string, id: string | undefined, value: string, shipping: ShippingCredential, signal: AbortSignal) {
    const current = (await shippingRows(appId)).find(row => row.providerId === shipping.providerId);
    if (current?.id !== id) return fail('The saved connection changed. Reopen Ship and try again.');
    const saved = await save({ appId, id, name: slots[shipping.providerId], value }, signal, shipping);
    return { ...shipping, id: saved.id };
  }
  async function openShipping(appId: string, id: string, providerId: ShippingCredential['providerId']) {
    const row = (await read()).find(row => row.appId === appId && row.id === id && row.shipping?.providerId === providerId);
    if (!row?.shipping || row.shipping.providerId === 'cloudflare-pages' || !(await active()).has(appId)) return undefined;
    try {
      await checkFile(keyFilePath);
      return { connection: { ...row.shipping!, id: row.id }, token: await sealer.open({ sealed: row.sealed }, { aad: aad(row) }) };
    } catch { return fail('Jenzi could not unlock this Ship connection.'); }
  }
  async function saveCloudflare(appId: string, value: string, input: { accountId: string; project: string; revision: number }, signal: AbortSignal) {
    const prior = await cloudflareConnection(appId);
    const shipping: CloudflareCredential = { providerId: 'cloudflare-pages', purpose: 'public-web',
      accountId: input.accountId, project: input.project, revision: input.revision + 1 };
    const saved = await save({ appId, id: prior?.id, name: 'jenzi.shipping.cloudflare-pages', value }, signal, shipping);
    return { ...shipping, id: saved.id };
  }
  async function cloudflareConnection(appId: string) {
    const row = (await read()).find(row => row.appId === appId && row.shipping?.providerId === 'cloudflare-pages');
    if (row?.shipping?.providerId === 'cloudflare-pages' && (await active()).has(appId)) return { ...row.shipping, id: row.id };
  }
  async function openCloudflare(appId: string, id: string, revision: number) {
    const row = (await read()).find(row => row.appId === appId && row.id === id);
    if (row?.shipping?.providerId !== 'cloudflare-pages' || row.shipping.purpose !== 'public-web'
      || row.shipping.revision !== revision || !(await active()).has(appId)) return undefined;
    try {
      await checkFile(keyFilePath);
      const token = await sealer.open({ sealed: row.sealed }, { aad: aad(row) });
      return { token, accountId: row.shipping.accountId, project: row.shipping.project };
    } catch { return fail('Jenzi could not unlock the Cloudflare connection.'); }
  }
  async function openForTool({ appId, name }: { appId?: string; name: string }) {
    if (appId && !(await active()).has(appId)) return undefined;
    const row = (await read()).find(row => row.name === name && row.appId === appId && !row.shipping && !reserved(row.name));
    if (!row) return undefined;
    try {
      await checkFile(keyFilePath);
      return await sealer.open({ sealed: row.sealed }, { aad: aad(row) });
    } catch { return fail('Jenzi could not decrypt the requested credential.'); }
  }
  /** The Jenzi-wide GitHub or Expo token, for server code only. An app-scoped secret of the same name never counts. */
  const openWellKnown = (key: WellKnownKey) => openForTool({ name: wellKnownSecrets.find(entry => entry.key === key)!.name });
  async function findForRemoval(value: unknown) {
    const id = requireId(value, 'secret');
    return (await list()).find(row => row.id === id);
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
        try {
          await checkFile(keyFilePath);
          const sealed = await sealer.seal({ plaintext: value, key: await keyring.activeKey({}), aad: aad(next) });
          rows[index < 0 ? rows.length : index] = { ...next, sealed };
          return next.id;
        } catch { return fail('Jenzi could not encrypt this store key.'); }
      });
    },
    async open(scope: StoreBinding, revision: string) {
      const { matches } = await storeSlot(scope);
      const row = (await read()).find(matches);
      if (!row || row.id !== revision) return fail('Store connection changed.');
      try {
        await checkFile(keyFilePath);
        return await sealer.open({ sealed: row.sealed }, { aad: aad(row) });
      } catch { return fail('Jenzi could not unlock this store connection.'); }
    },
  };
  return { list, save, remove, findForRemoval, clearProject, openForTool, openWellKnown, shippingRows, saveShipping, openShipping, storeVault,
    saveCloudflare, openCloudflare, cloudflareConnection };
}
