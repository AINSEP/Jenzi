import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import type { SealedSecret } from '@jini-ai/core/contracts/vault';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { AesGcmSecretSealer, EnvOrFileKeyring } from '@jini-ai/platform/secrets';
import type { SecretMetadata } from '../shared.ts';

export type { SecretMetadata } from '../shared.ts';

export type ShippingCredential = {
  providerId: 'github' | 'github-pages'; repository: string; account: string; savedAt: string;
};
type Row = SecretMetadata & { sealed: SealedSecret; shipping?: ShippingCredential };
const slots = { github: 'jenzi.shipping.github', 'github-pages': 'jenzi.shipping.github-pages' } as const;

const metadata = ({ id, name, appId }: Row): SecretMetadata => ({ id, name, appId });
const fail = (message: string): never => { throw new ToolInputError({ message }); };
const aad = ({ id, name, appId, shipping }: SecretMetadata & { shipping?: ShippingCredential }) =>
  JSON.stringify(['jenzi-secret-v1', id, appId ?? null, name, ...(shipping ? [shipping.providerId, shipping.repository, shipping.account] : [])]);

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
    return rows.filter(row => !row.appId || ids.has(row.appId)).filter(row => !row.shipping).map(metadata);
  }
  async function save(input: Record<string, unknown>, signal: AbortSignal, shipping?: ShippingCredential) {
    const value = input.value;
    if (typeof value !== 'string' || !value.trim() || value.length > 16_384) return fail('Enter a secret value of up to 16,384 characters.');
    const replace = input.id === undefined ? undefined : requireId(input.id, 'secret');
    return mutate(signal, async (rows) => {
      const index = replace === undefined ? -1 : rows.findIndex(row => row.id === replace);
      const prior = index < 0 ? undefined : rows[index];
      if (replace && !prior) return fail('Secret not found. Reload the list and try again.');
      if (shipping && replace && (!prior?.shipping || prior.appId !== input.appId || prior.shipping.providerId !== shipping.providerId)) return fail('The selected Ship connection changed.');
      if (prior?.shipping && !shipping) return fail('Manage this credential in Ship.');
      const name = prior?.name ?? input.name;
      if (typeof name === 'string' && name.startsWith('jenzi.shipping.') && !shipping) return fail('Manage this credential in Ship.');
      if (typeof name !== 'string' || !/^[\w.-]{1,80}$/.test(name)) return fail('Use 1–80 letters, numbers, dots, hyphens or underscores for the secret name.');
      const appId = prior ? prior.appId : input.appId === undefined ? undefined : requireId(input.appId, 'app');
      if (appId && !(await active()).has(appId)) return fail('Project not found.');
      if (!prior && rows.some(row => row.name === name && row.appId === appId)) return fail('That secret already exists in this scope. Use Replace.');
      if (shipping && rows.some(row => row.appId === appId && row.shipping?.providerId !== shipping.providerId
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
      if (row.shipping) return fail('Manage this credential in Ship.');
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
    return (await read()).filter(row => row.appId === appId && row.shipping).map(row => ({
      ...row.shipping!, id: row.id,
    }));
  }
  async function saveShipping(appId: string, id: string | undefined, value: string, shipping: ShippingCredential, signal: AbortSignal) {
    const current = (await shippingRows(appId)).find(row => row.providerId === shipping.providerId);
    if (current?.id !== id) return fail('The saved connection changed. Reopen Ship and try again.');
    const saved = await save({ appId, id, name: slots[shipping.providerId], value }, signal, shipping);
    return { ...shipping, id: saved.id };
  }
  async function openShipping(appId: string, id: string, providerId: ShippingCredential['providerId']) {
    const row = (await read()).find(row => row.appId === appId && row.id === id && row.shipping?.providerId === providerId);
    if (!row || !(await active()).has(appId)) return undefined;
    try {
      await checkFile(keyFilePath);
      return { connection: { ...row.shipping!, id: row.id }, token: await sealer.open({ sealed: row.sealed }, { aad: aad(row) }) };
    } catch { return fail('Jenzi could not unlock this Ship connection.'); }
  }
  async function openForTool({ appId, name }: { appId?: string; name: string }) {
    if (appId && !(await active()).has(appId)) return undefined;
    const row = (await read()).find(row => row.name === name && row.appId === appId && !row.shipping);
    if (!row) return undefined;
    try {
      await checkFile(keyFilePath);
      return await sealer.open({ sealed: row.sealed }, { aad: aad(row) });
    } catch { return fail('Jenzi could not decrypt the requested credential.'); }
  }
  async function findForRemoval(value: unknown) {
    const id = requireId(value, 'secret');
    return (await list()).find(row => row.id === id);
  }
  return { list, save, remove, findForRemoval, clearProject, openForTool, shippingRows, saveShipping, openShipping };
}
