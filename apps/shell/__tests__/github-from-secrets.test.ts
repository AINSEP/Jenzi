import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, expect, it, vi } from 'vitest';
import { FakeGitHub } from '../e2e/fixtures/ship-fake-github.ts';
import { createShippingOperations } from '@jenzi/shipping/server';

const appId = '11111111-1111-4111-8111-111111111111';
const windowId = '22222222-2222-4222-8222-222222222222';
const token = 'github_pat_from_the_secrets_page';
const isId = (value: unknown): value is string => typeof value === 'string' && /^[\da-f-]{36}$/.test(value);

function setup(options: { token?: string; asset?: { path: string; bytes: Uint8Array; sha256: string } } = { token }) {
  const github = new FakeGitHub();
  github.folder = 'jenzi-' + appId;
  const rows: { id: string; providerId: 'github' | 'github-pages'; repository: string; account: string; savedAt: string }[] = [];
  const savedIds = new Map<string, string>();
  const live = { token: options.token, id: 'source-id', pages: 'github_pat_pages_only', revision: 'r1' };
  const ops = createShippingOperations({
    location: () => '/tmp/none', ownerId: 'owner', transport: { http: { send: async ({ request }) => {
      if (request.method === 'GET' && new URL(request.url).pathname === '/user') {
        github.calls.push(request);
        return { status: 200, headers: {}, bodyText: JSON.stringify({ login: 'octo' }) };
      }
      if (new URL(request.url).pathname === '/repos/octo/site') {
        github.calls.push(request);
        return { status: 200, headers: {}, bodyText: JSON.stringify({ visibility: 'public', permissions: { push: true } }) };
      }
      return github.send(request);
    } } },
    resolveApp: async () => ({ id: appId, name: 'Notes' }),
    readSource: async () => ({ files: { 'package.json': '{"name":"notes"}', 'web/src/main.jsx': 'export default 1;' }, revision: live.revision,
      ...(options.asset && { assetBytes: { [options.asset.path]: options.asset.bytes },
        assetMetadata: { [options.asset.path]: { size: options.asset.bytes.length, sha256: options.asset.sha256 } } }) }),
    windowBinding: value => JSON.stringify(['owner', value]), isId,
    connectionPath: id => '/ship/' + id, downloadPath: (id, plan) => '/dl/' + id + '/' + plan,
    secrets: {
      resolveForTool: async (input: { appId: string; name: string }) => {
        expect(input.appId).toBe(appId);
        if (input.name === 'GITHUB_PAGES_TOKEN') return { id: 'pages-id', value: live.pages };
        expect(input.name).toBe('GITHUB_TOKEN');
        return live.token && { id: live.id, value: live.token };
      },
      shippingRows: async () => rows.map(row => ({ ...row })),
      openShipping: async (_app: string, id: string, providerId: 'github' | 'github-pages') => {
        const connection = rows.find(row => row.id === id && row.providerId === providerId);
        return connection ? { ...connection } : undefined;
      },
      saveShipping: async (_app: string, id: string | undefined, value: string, credential: { providerId: 'github' | 'github-pages'; repository: string; account: string; savedAt: string }) => {
        const row = { ...credential, id: id ?? 'row-' + (rows.length + 1) };
        rows.splice(0, rows.length, ...rows.filter(other => other.providerId !== credential.providerId), row);
        savedIds.set(row.id, value);
        return row;
      },
    } as never,
  });
  return { github, ops, live, savedIds, rows };
}
const signal = new AbortController().signal;
const save = (ops: ReturnType<typeof setup>['ops'], extra: Record<string, unknown> = {}) =>
  ops.ownerDispatch('shipping.credential_save', { id: appId, providerId: 'github', repository: 'octo/backups', ...extra }, signal);
const scope = { windowId, onConfirm: async () => 'confirm' as const };

describe('Ship reads the GitHub token from Secrets', () => {
  it('asks for the token on the Secrets page when none is saved, and never takes one from the form', async () => {
    const { ops, github } = setup({ token: undefined });
    await expect(save(ops, { token })).rejects.toThrow('Add your GitHub token on the Secrets page first.');
    expect(github.calls).toHaveLength(0);
  });

  it('verifies and saves the connection with the Secrets token, ignoring a typed one', async () => {
    const { ops, github, savedIds } = setup();
    const saved = await save(ops, { token: 'github_pat_typed_in_the_form' });
    expect(saved).toMatchObject({ providerId: 'github', repository: 'octo/backups' });
    expect(github.calls.every(call => call.headers?.Authorization === 'Bearer ' + token || call.headers?.authorization === 'Bearer ' + token)).toBe(true);
    expect([...savedIds.values()]).toEqual(['source-id']);
    expect(JSON.stringify(saved)).not.toContain('github_pat');
  });

  it('uses a dedicated Pages credential and only passes its revision to connection persistence', async () => {
    const { ops, github, savedIds, live } = setup();
    await save(ops, { providerId: 'github-pages', repository: 'octo/site' });
    expect(github.calls.length).toBeGreaterThan(0);
    for (const call of github.calls) expect(JSON.stringify(call.headers)).toContain(live.pages);
    expect([...savedIds.values()]).toEqual(['pages-id']);
  });

  it('refuses an approval if the selected source token changed after review', async () => {
    const { ops, github, live } = setup();
    await save(ops);
    const plan = await ops.dispatch('shipping.push_plan', { id: appId, windowId }, signal, scope) as { planId: string };
    live.id = 'new-id';
    await expect(ops.dispatch('shipping.push', { id: appId, windowId, planId: plan.planId }, signal, scope)).rejects.toThrow(/changed/);
    expect(github.writes()).toHaveLength(0);
  });

  it('plans with the current Secrets token and refuses once it is removed', async () => {
    const { ops, github, live } = setup();
    await save(ops);
    github.calls.length = 0;
    await ops.dispatch('shipping.push_plan', { id: appId, windowId }, signal, scope);
    expect(github.calls.length).toBeGreaterThan(0);
    for (const call of github.calls) expect(JSON.stringify(call.headers)).toContain(token);
    live.token = undefined;
    await expect(ops.dispatch('shipping.push_plan', { id: appId, windowId }, signal, scope)).rejects.toThrow('Add your GitHub token on the Secrets page first.');
  });
});

describe('Ship accepts the GitHub token and repository the owner chose', () => {
  it('saves with a classic personal access token, not only a fine-grained one', async () => {
    const { ops } = setup({ token: 'ghp_classic_token_from_the_secrets_page' });
    await expect(save(ops)).resolves.toMatchObject({ providerId: 'github', repository: 'octo/backups' });
  });

  it('saves a public source repository with a warning instead of refusing it', async () => {
    const { ops, github, rows } = setup();
    github.state.visibility = 'public';
    const saved = await save(ops) as { warning?: string };
    expect(saved).toMatchObject({ providerId: 'github', repository: 'octo/backups' });
    expect(saved.warning).toMatch(/public/);
    expect(JSON.stringify(rows)).not.toContain('warning');
  });

  it('still refuses a repository the token cannot write to', async () => {
    const { ops, github } = setup();
    github.state.push = false;
    await expect(save(ops)).rejects.toThrow(/Contents write permission/);
  });
});

describe('Ship works with an empty GitHub repository', () => {
  it('plans an empty repository, makes the first commit after approval, then pushes the app', async () => {
    const { ops, github } = setup();
    github.state.empty = true;
    await save(ops);
    const plan = await ops.dispatch('shipping.push_plan', { id: appId, windowId }, signal, scope) as { planId: string; repository: string; empty?: boolean };
    expect(plan.empty).toBe(true);
    expect(github.writes()).toHaveLength(0);
    const result = await ops.dispatch('shipping.push', { id: appId, windowId, planId: plan.planId }, signal, scope) as { commitSha?: string };
    expect(result.commitSha).toBe(github.commitSha);
    expect(github.writeRoutes()[0]).toBe('PUT /contents/README.md');
    expect([...github.files.keys()]).toContain('jenzi-' + appId + '/jenzi-source.json');
    expect(github.unexpected).toEqual([]);
  });

  it('leaves an empty repository untouched when the reviewed revision becomes stale', async () => {
    const { ops, github, live } = setup();
    github.state.empty = true;
    await save(ops);
    const plan = await ops.dispatch('shipping.push_plan', { id: appId, windowId }, signal, scope) as { planId: string };
    const approval = { windowId, onConfirm: async () => {
      live.revision = 'r2';
      return 'confirm' as const;
    } };

    await expect(ops.dispatch('shipping.push', { id: appId, planId: plan.planId }, signal, approval))
      .rejects.toThrow('The saved source or dependency pins changed. Plan again.');
    expect(github.writeRoutes()).toEqual([]);
    expect(github.state.empty).toBe(true);
  });

  it.each([
    ['assets/photo.jpg', () => readFile(new URL('../e2e/fixtures/asset-blue.jpg', import.meta.url))],
    ['web/assets/café logo.svg', () => Buffer.from('\ufeff<svg xmlns="http://www.w3.org/2000/svg"/>')],
  ] as const)('pushes exact reviewed bytes and the Jini digest for %s', async (path, load) => {
    const bytes = await load();
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const { ops, github } = setup({ token, asset: { path, bytes, sha256 } });
    await save(ops);
    const plan = await ops.dispatch('shipping.push_plan', { id: appId, windowId }, signal, scope) as { planId: string };
    await expect(ops.dispatch('shipping.push', { id: appId, windowId, planId: plan.planId }, signal, scope))
      .resolves.toMatchObject({ commitSha: github.commitSha });
    const uploaded = github.files.get(github.folder + '/' + path);
    expect(uploaded).toEqual(bytes);
    const manifest = JSON.parse(github.files.get(github.folder + '/jenzi-source.json')!.toString());
    expect(manifest.files).toContainEqual({ path, bytes: bytes.length, sha256 });
  });

  it.each([
    ['assets/vault.svg', '<svg/>'],
    ['assets/logo.svg', 'ghp_' + 'A'.repeat(36)],
  ])('omits and reports protected asset %s in a source push', async (path, content) => {
    const bytes = Buffer.from(content);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const { ops, github } = setup({ token, asset: { path, bytes, sha256 } });
    await save(ops);
    const plan = await ops.dispatch('shipping.push_plan', { id: appId, windowId }, signal, scope) as { planId: string; skipped: unknown[] };
    expect(plan.skipped).toEqual([{ path, reason: expect.any(String) }]);
    const onConfirm = vi.fn(async () => 'confirm' as const);
    await expect(ops.dispatch('shipping.push', { id: appId, windowId, planId: plan.planId }, signal, { windowId, onConfirm }))
      .resolves.toMatchObject({ commitSha: github.commitSha, skipped: plan.skipped });
    expect(onConfirm).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      details: expect.arrayContaining([{ label: 'Skipped file', value: path + ' — ' + (plan.skipped[0] as { reason: string }).reason }]),
    }));
    expect(github.files.has(github.folder + '/' + path)).toBe(false);
  });

  it('refuses to seed anything but the first README, even from a repository that is not empty', async () => {
    const { ops, github } = setup();
    await save(ops);
    const plan = await ops.dispatch('shipping.push_plan', { id: appId, windowId }, signal, scope) as { planId: string; empty?: boolean };
    expect(plan.empty).toBeFalsy();
    await ops.dispatch('shipping.push', { id: appId, windowId, planId: plan.planId }, signal, scope);
    expect(github.writeRoutes().some(route => route.startsWith('PUT'))).toBe(false);
  });
});
