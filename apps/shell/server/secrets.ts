import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ToolInputError } from '@jini-ai/core';
import type { SealedSecret } from '@jini-ai/core/contracts/vault';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { AesGcmSecretSealer, EnvOrFileKeyring } from '@jini-ai/platform/secrets';
import type { AppSummary, SecretMetadata } from '../src/shared/contracts.ts';
import { designId } from './design/store.ts';

type Row = SecretMetadata & { sealed: SealedSecret };
const metadata = ({ id, name, appId }: Row): SecretMetadata => ({ id, name, appId });
const fail = (message: string): never => { throw new ToolInputError({ message }); };
const aad = ({ id, name, appId }: SecretMetadata) => JSON.stringify(['jenzi-secret-v1', id, appId ?? null, name]);

/** No route or agent registration can return a plaintext value. Only a server-side consumer can open it. */
export function createSecrets(dataDir: string, listApps: () => Promise<AppSummary[]>) {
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
  const active = async () => new Set((await listApps()).map(({ id }) => id));
  async function list() {
    const [rows, ids] = await Promise.all([read(), active()]);
    return rows.filter(row => !row.appId || ids.has(row.appId)).map(metadata);
  }
  async function save(input: Record<string, unknown>, signal: AbortSignal) {
    const value = input.value;
    if (typeof value !== 'string' || !value.trim() || value.length > 16_384) return fail('Enter a secret value of up to 16,384 characters.');
    const replace = input.id === undefined ? undefined : designId(input.id, 'secret');
    return mutate(signal, async (rows) => {
      const index = replace === undefined ? -1 : rows.findIndex(row => row.id === replace);
      const prior = index < 0 ? undefined : rows[index];
      if (replace && !prior) return fail('Secret not found. Reload the list and try again.');
      const name = prior?.name ?? input.name;
      if (typeof name !== 'string' || !/^[\w.-]{1,80}$/.test(name)) return fail('Use 1–80 letters, numbers, dots, hyphens or underscores for the secret name.');
      const appId = prior ? prior.appId : input.appId === undefined ? undefined : designId(input.appId, 'app');
      if (appId && !(await active()).has(appId)) return fail('Project not found.');
      if (!prior && rows.some(row => row.name === name && row.appId === appId)) return fail('That secret already exists in this scope. Use Replace.');
      // A replacement gets a fresh ID so an outstanding approval cannot delete the new value.
      const next = { id: randomUUID(), name, appId };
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
    const key = designId(id, 'secret');
    return mutate(signal, async rows => {
      const index = rows.findIndex(row => row.id === key);
      const row = rows[index];
      if (index < 0 || (row.appId && !(await active()).has(row.appId))) return fail('Secret not found.');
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
  async function openForTool({ appId, name }: { appId?: string; name: string }) {
    if (appId && !(await active()).has(appId)) return undefined;
    const row = (await read()).find(row => row.name === name && row.appId === appId);
    if (!row) return undefined;
    try {
      await checkFile(keyFilePath);
      return await sealer.open({ sealed: row.sealed }, { aad: aad(row) });
    } catch { return fail('Jenzi could not decrypt the requested credential.'); }
  }
  return { list, save, remove, clearProject, openForTool };
}
