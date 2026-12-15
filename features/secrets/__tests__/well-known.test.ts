import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createSecrets } from '../src/server/index.ts';
import { wellKnownSecrets } from '../src/shared.ts';

const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(dir => rm(dir, { recursive: true, force: true }))); });
async function vault() {
  const dir = await mkdtemp(join(tmpdir(), 'jenzi-secrets-'));
  dirs.push(dir);
  return createSecrets(dir, { listProjectIds: async () => ['11111111-1111-4111-8111-111111111111'],
    isId: (value): value is string => typeof value === 'string' && /^[\da-f-]{36}$/.test(value) });
}
const signal = new AbortController().signal;

describe('well-known Secrets entries', () => {
  it('names the GitHub and Expo tokens with plain how-to-get-it help and links', () => {
    expect(wellKnownSecrets.map(entry => entry.title)).toEqual(['GitHub token', 'Expo access token', 'GitHub Pages token', 'Cloudflare API token']);
    const [github, expo] = wellKnownSecrets;
    expect(github!.link.href).toMatch(/^https:\/\/github\.com\/settings\/personal-access-tokens\/new$/);
    expect(github!.steps.join(' ')).toMatch(/Only select repositories/);
    expect(github!.steps.join(' ')).toMatch(/Contents: Read and write/);
    expect(expo!.link.href).toBe('https://expo.dev/settings/access-tokens');
    expect(expo!.steps.join(' ')).toMatch(/Access tokens/);
    for (const entry of wellKnownSecrets) expect(entry.name).toMatch(/^[\w.-]{1,80}$/);
  });

  it('opens a saved token for server code and never from an app-scoped lookalike', async () => {
    const secrets = await vault();
    expect(await secrets.openWellKnown('github')).toBeUndefined();
    await secrets.save({ name: 'GITHUB_TOKEN', appId: '11111111-1111-4111-8111-111111111111', value: 'github_pat_app_only' }, signal);
    expect(await secrets.openWellKnown('github')).toBeUndefined();
    await secrets.save({ name: 'GITHUB_TOKEN', value: 'github_pat_global' }, signal);
    await secrets.save({ name: 'EXPO_TOKEN', value: 'expo-token-value' }, signal);
    expect(await secrets.openWellKnown('github')).toBe('github_pat_global');
    expect(await secrets.openWellKnown('expo')).toBe('expo-token-value');
    expect(JSON.stringify(await secrets.list())).not.toMatch(/github_pat_global|expo-token-value/);
  });
});
