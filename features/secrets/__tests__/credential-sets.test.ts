import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { AesGcmSecretSealer, EnvOrFileKeyring } from '@jini-ai/platform/secrets';
import { createSecrets } from '../src/server/index.ts';

const dirs: string[] = [];
const first = randomUUID(), second = randomUUID(), inactive = randomUUID();
const signal = new AbortController().signal;
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-sets-'));
  dirs.push(dir);
  const file = join(dir, 'secrets.json');
  const ids: string[] = [first, second];
  const bind = () => createSecrets(dir, { listProjectIds: async () => ids,
    isId: (value): value is string => typeof value === 'string' && /^[\da-f-]{36}$/.test(value) });
  const keyring = new EnvOrFileKeyring({ env: { read: () => undefined }, envVarName: 'JENZI_SECRETS_KEY',
    keyFilePath: join(dir, '.jenzi-secrets-key'), hkdfSalt: 'jenzi-secrets-v1', allowFileFallback: true, allowFileAutoGenerate: true });
  const sealer = new AesGcmSecretSealer({ keyring });
  async function old(name: string, value: string, appId?: string, shipping?: Record<string, unknown>) {
    const id = randomUUID();
    const extra = shipping?.providerId === 'cloudflare-pages'
      ? [shipping.providerId, shipping.accountId, shipping.project, shipping.purpose, shipping.revision]
      : shipping ? [shipping.providerId, shipping.repository, shipping.account] : [];
    const aad = JSON.stringify(['jenzi-secret-v1', id, appId ?? null, name, ...extra]);
    return { id, name, appId, shipping, sealed: await sealer.seal({ plaintext: value, key: await keyring.activeKey({}), aad }) };
  }
  return { file, ids, old, bind };
}

it('selects one credential set per scope and never combines fields or reveals values', async () => {
  const { bind, file } = await fixture();
  const secrets = bind();
  const name = 'PROVIDER';
  await secrets.save({ name, value: 'wide-key', fields: [{ name: 'region', value: 'wide-region' }] }, signal);
  const app = await secrets.save({ name, appId: first, value: 'app-key', fields: [{ name: 'extra', value: 'app-extra' }] }, signal);
  expect(await bind().openForTool({ name, appId: first })).toBe('app-key');
  expect(await bind().openForTool({ name, appId: first, field: 'extra' })).toBe('app-extra');
  expect(await bind().openForTool({ name, appId: first, field: 'region' })).toBeUndefined();
  expect(await bind().openForTool({ name, appId: second, field: 'region' })).toBe('wide-region');
  expect(await bind().openForTool({ name, appId: inactive })).toBeUndefined();
  const rotate = await secrets.save({ id: app.id, value: 'new-key' }, signal);
  expect(await bind().openForTool({ name, appId: first, field: 'extra' })).toBe('app-extra');
  await expect(secrets.remove(app.id, signal)).rejects.toThrow();
  await expect(secrets.save({ id: rotate.id, appId: second, value: 'bad' }, signal)).rejects.toThrow();
  for (const fields of [[{ name: 'bad', value: '' }], [{ name: 'x', value: 'a' }, { name: 'x', value: 'b' }]]) {
    await expect(secrets.save({ name: 'BAD', value: 'bad', fields }, signal)).rejects.toThrow();
  }
  const evidence = JSON.stringify([await secrets.list(), app, rotate, await readFile(file, 'utf8')]);
  expect(evidence).not.toMatch(/wide-key|wide-region|app-key|app-extra|new-key/);
});

it('removes a saved field on replacement and stops resolving a deleted key after reopening', async () => {
  const { bind } = await fixture();
  const scope = { name: 'SERVICE', appId: first };
  const extra = { ...scope, field: 'region' };
  const saved = await bind().save({ ...scope, value: 'initial', fields: [{ name: 'region', value: 'west' }] }, signal);
  expect(await bind().openForTool(extra)).toBe('west');

  const replaced = await bind().save({ id: saved.id, value: 'updated', fields: [] }, signal);
  expect(await bind().openForTool(extra)).toBeUndefined();
  expect(await bind().openForTool(scope)).toBe('updated');

  await bind().remove(replaced.id, signal);
  expect(await bind().openForTool(scope)).toBeUndefined();
  expect(await bind().openForTool(extra)).toBeUndefined();
});

it('reseals v1 app, global, store, source and Pages secrets without merging apps or overwriting a collision', async () => {
  const { bind, file, old, ids } = await fixture();
  const git = { providerId: 'github', repository: 'octo/source', account: 'octo', savedAt: 'then' };
  const pages = { ...git, providerId: 'github-pages', repository: 'octo/site' };
  const cloud = { providerId: 'cloudflare-pages', accountId: 'a'.repeat(32), purpose: 'public-web', project: 'site', revision: 4 };
  const scope = { appId: first, store: 'google-play-publishing', accountRef: 'fixture-play', purpose: 'fixture-eas-submit' } as const;
  const store = await old('jenzi.store.google-play-publishing.fixture-play.fixture-eas-submit', 'fixture-private', first);
  const cf = await old('jenzi.shipping.cloudflare-pages', 'cloud-private', first, cloud);
  const rows = [await old('GITHUB_TOKEN', 'wide-private'), await old('GITHUB_TOKEN', 'first-private', first),
    await old('jenzi.shipping.github', 'old-private', first, git), await old('jenzi.shipping.github', 'second-private', second, git),
    await old('jenzi.shipping.github-pages', 'pages-private', first, pages),
    await old('jenzi.shipping.github-pages', 'stored-on-the-secrets-page', second, pages),
    await old('HIDDEN', 'inactive-private', inactive), cf, store];
  await writeFile(file, JSON.stringify(rows));
  const secrets = bind();
  const [list] = await Promise.all([secrets.list(), bind().list()]);
  expect(await secrets.openForTool({ name: 'GITHUB_TOKEN', appId: first })).toBe('first-private');
  expect(await secrets.openForTool({ name: 'GITHUB_TOKEN', appId: second })).toBe('second-private');
  expect(await secrets.openForTool({ name: 'GITHUB_TOKEN' })).toBe('wide-private');
  expect(await secrets.openForTool({ name: 'GITHUB_PAGES_TOKEN', appId: first })).toBe('pages-private');
  expect(await secrets.openForTool({ name: 'GITHUB_TOKEN_LEGACY', appId: first })).toBe('old-private');
  expect(await secrets.openCloudflare(first, cf.id, 4)).toMatchObject({ token: 'cloud-private' });
  expect(await secrets.openCloudflare(second, cf.id, 4)).toBeUndefined();
  expect(await secrets.storeVault.open(scope, store.id)).toBe('fixture-private');
  expect(list.some(row => row.name.startsWith('jenzi.') || row.appId === inactive)).toBe(false);
  expect(list.some(row => row.name === 'GITHUB_PAGES_TOKEN' && row.appId === second)).toBe(false);
  ids.push(inactive);
  expect(await bind().openForTool({ appId: inactive, name: 'HIDDEN' })).toBe('inactive-private');
  const migrated = await readFile(file, 'utf8');
  expect(migrated).not.toMatch(/-private|stored-on-the-secrets-page/);
  expect(JSON.parse(migrated).version).toBe(2);
  await bind().list();
  expect(await readFile(file, 'utf8')).toBe(migrated);
  await secrets.clearProject(first);
  expect(await secrets.openForTool({ name: 'GITHUB_TOKEN', appId: second })).toBe('second-private');
});

it('leaves every original byte intact if any legacy row cannot be authenticated', async () => {
  const { bind, file, old } = await fixture();
  const corrupt = await old('TOKEN', 'old-private', first);
  const bytes = JSON.stringify([await old('OTHER', 'keep-private'), { ...corrupt, appId: second }]);
  await writeFile(file, bytes);
  await expect(bind().list()).rejects.toThrow(/secret store/);
  await expect(bind().save({ name: 'CHANGE', value: 'new-private' }, signal)).rejects.toThrow(/secret store/);
  expect(await readFile(file, 'utf8')).toBe(bytes);
});

it('saves a credential set with more than thirty-two additional values', async () => {
  const { bind } = await fixture();
  const fields = Array.from({ length: 33 }, (_, index) => ({ name: 'field-' + index, value: 'value-' + index }));
  await bind().save({ name: 'MANY', value: 'main', fields }, signal);
  expect(await bind().openForTool({ name: 'MANY', field: 'field-32' })).toBe('value-32');
});
