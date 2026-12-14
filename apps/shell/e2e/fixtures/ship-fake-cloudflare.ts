import assert from 'node:assert/strict';
import type { ShippingTransport } from '@jenzi/shipping/server';

type Fixture = NonNullable<ShippingTransport['cloudflareFixture']>;
type Remote = NonNullable<ReturnType<Fixture['inspect']>>;
type Approved = NonNullable<Parameters<Fixture['fetch']>[2]>;
const success = (result: unknown) => Response.json({ success: true, result });
const refusal = (status: number) => Response.json({ success: false }, { status });

/** Simulates the Pages API on the host side of the shipped plugin, including the future Jini
 * ownership gate. Only canonical request paths are logged. No transport can reach the network. */
export class FakeCloudflare implements Fixture {
  accountId = 'a'.repeat(32);
  project = 'disposable-jenzi-project';
  remote?: Remote;
  calls: string[] = [];
  uploads = 0;
  deployments = 0;
  creates = 0;
  race = false;
  rejectAccount = false;
  loseCreate = false;
  afterCreate?: () => Promise<void>;
  beforeUpload?: () => Promise<void>;
  proofOverride?: string;
  files = new Map<string, Buffer>();
  blobs = new Map<string, Buffer>();
  verifyAction: Fixture['verifyAction'] = async () => false;

  inspect(accountId: string, project: string) {
    assert.equal(accountId, this.accountId);
    assert.equal(project, this.project);
    return this.remote && { ...this.remote };
  }
  async readProof(url: string, signal: AbortSignal) {
    signal.throwIfAborted();
    assert.equal(url, 'https://' + this.project + '.pages.dev');
    return this.proofOverride ?? this.files.get('/jenzi-proof.txt')!.toString('utf8');
  }
  foreign(): Remote {
    return { appId: 'foreign', projectId: 'foreign-id', requestId: 'foreign-request', branch: 'main',
      deploymentId: 'deployment-foreign', production: 'deployment-foreign' };
  }
  private allowed({ appId, plan }: Approved) {
    const remote = this.remote;
    return remote && remote.appId === appId && remote.branch === plan.branch && remote.production === plan.production
      && remote.deploymentId === plan.latestDeployment && (plan.effect === 'create' ? remote.requestId === plan.planId : remote.projectId === plan.projectId);
  }
  async fetch(input: string, init: RequestInit, approved?: Approved) {
    const url = new URL(input);
    assert.equal(url.origin, 'https://api.cloudflare.com');
    assert.equal(init.redirect, 'error');
    assert.ok(new Headers(init.headers).has('authorization'));
    const path = url.pathname;
    this.calls.push(init.method + ' ' + path);
    const base = '/client/v4/accounts/' + this.accountId;
    const list = base + '/pages/projects';
    const detail = list + '/' + this.project;
    const row = () => ({ name: this.project, id: this.remote!.projectId, production_branch: this.remote!.branch });
    if (init.method === 'GET') {
      if (path === base + '/tokens/verify') return success({ status: 'active' });
      if (path === list) {
        assert.equal(url.searchParams.get('per_page'), '10');
        if (this.rejectAccount) return Response.json({ success: false,
          errors: [{ message: new Headers(init.headers).get('authorization') }] }, { status: 403 });
        return success(this.remote ? [row()] : []);
      }
      if (path === detail) return this.remote ? success(row()) : refusal(404);
      if (path === detail + '/upload-token') {
        await this.beforeUpload?.();
        return approved && this.allowed(approved) ? success({ jwt: 'fixture-only' }) : refusal(403);
      }
      return refusal(404);
    }
    assert.equal(init.method, 'POST');
    assert.ok(approved);
    const { plan, appId } = approved;
    assert.equal(plan.project, this.project);
    assert.equal(plan.accountId, this.accountId);
    if (path === list) {
      if (this.race) this.remote = this.foreign();
      if (this.remote || plan.effect !== 'create') return refusal(409);
      assert.deepEqual(JSON.parse(String(init.body)), { name: this.project, production_branch: 'main' });
      this.creates++;
      this.remote = { appId, projectId: 'owned-project', requestId: plan.planId, branch: plan.branch, deploymentId: null, production: null };
      await this.afterCreate?.();
      if (this.loseCreate) throw new Error('Lost the create acknowledgement');
      return success(row());
    }
    if (!this.remote || !this.allowed(approved)) return refusal(403);
    const assets = '/client/v4/pages/assets/';
    if (path === assets + 'check-missing') return success(JSON.parse(String(init.body)).hashes);
    if (path === assets + 'upload') {
      this.uploads++;
      for (const { key, value } of JSON.parse(String(init.body))) this.blobs.set(key, Buffer.from(value, 'base64'));
      return success({});
    }
    if (path === assets + 'upsert-hashes') return success({});
    if (path !== detail + '/deployments') return refusal(404);
    const form = init.body;
    assert.ok(form instanceof FormData);
    assert.equal(form.get('branch'), 'main');
    const manifest: Record<string, string> = JSON.parse(String(form.get('manifest')));
    this.files = new Map(Object.entries(manifest).map(([name, hash]) => {
      const bytes = this.blobs.get(hash);
      assert.ok(bytes);
      return [name, bytes] as const;
    }));
    this.remote.deploymentId = 'deployment-' + (++this.deployments);
    this.remote.requestId = plan.planId;
    return success({ id: this.remote.deploymentId });
  }
}
