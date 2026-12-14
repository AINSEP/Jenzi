import { describe, expect, it } from 'vitest';
import { FakeGitHub } from '../../../apps/shell/e2e/fixtures/ship-fake-github.ts';
import { createShippingOperations } from '../src/server/operations.ts';

const appId = '11111111-1111-4111-8111-111111111111';
const windowId = '22222222-2222-4222-8222-222222222222';
const token = 'github_pat_from_the_secrets_page';
const isId = (value: unknown): value is string => typeof value === 'string' && /^[\da-f-]{36}$/.test(value);

function setup(options: { token?: string } = { token }) {
  const github = new FakeGitHub();
  github.folder = 'jenzi-' + appId;
  const rows: { id: string; providerId: 'github' | 'github-pages'; repository: string; account: string; savedAt: string }[] = [];
  const sealed = new Map<string, string>();
  const live = { token: options.token as string | undefined };
  const ops = createShippingOperations({
    location: () => '/tmp/none', ownerId: 'owner', transport: { http: { send: async ({ request }) => {
      if (request.method === 'GET' && new URL(request.url).pathname === '/user') {
        github.calls.push(request);
        return { status: 200, headers: {}, bodyText: JSON.stringify({ login: 'octo' }) };
      }
      return github.send(request);
    } } },
    resolveApp: async () => ({ id: appId, name: 'Notes' }),
    readSource: async () => ({ files: { 'package.json': '{"name":"notes"}', 'web/src/main.jsx': 'export default 1;' }, revision: 'r1' }),
    windowBinding: value => JSON.stringify(['owner', value]), isId,
    connectionPath: id => '/ship/' + id, downloadPath: (id, plan) => '/dl/' + id + '/' + plan,
    secrets: {
      githubToken: async () => live.token,
      shippingRows: async () => rows.map(row => ({ ...row })),
      openShipping: async (_app: string, id: string, providerId: 'github' | 'github-pages') => {
        const connection = rows.find(row => row.id === id && row.providerId === providerId);
        return connection ? { connection: { ...connection }, token: sealed.get(id)! } : undefined;
      },
      saveShipping: async (_app: string, id: string | undefined, value: string, credential: { providerId: 'github' | 'github-pages'; repository: string; account: string; savedAt: string }) => {
        const row = { ...credential, id: id ?? 'row-' + (rows.length + 1) };
        rows.splice(0, rows.length, ...rows.filter(other => other.providerId !== credential.providerId), row);
        sealed.set(row.id, value);
        return row;
      },
    } as never,
  });
  return { github, ops, live, sealed, rows };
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
    const { ops, github, sealed } = setup();
    const saved = await save(ops, { token: 'github_pat_typed_in_the_form' });
    expect(saved).toMatchObject({ providerId: 'github', repository: 'octo/backups' });
    expect(github.calls.every(call => call.headers?.Authorization === 'Bearer ' + token || call.headers?.authorization === 'Bearer ' + token)).toBe(true);
    expect([...sealed.values()]).not.toContain(token);
    expect(JSON.stringify(saved)).not.toContain('github_pat');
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

  it('refuses to seed anything but the first README, even from a repository that is not empty', async () => {
    const { ops, github } = setup();
    await save(ops);
    const plan = await ops.dispatch('shipping.push_plan', { id: appId, windowId }, signal, scope) as { planId: string; empty?: boolean };
    expect(plan.empty).toBeFalsy();
    await ops.dispatch('shipping.push', { id: appId, windowId, planId: plan.planId }, signal, scope);
    expect(github.writeRoutes().some(route => route.startsWith('PUT'))).toBe(false);
  });
});
