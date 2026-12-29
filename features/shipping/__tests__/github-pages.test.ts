import { expect, it } from 'vitest';
import { createShippingGitHub } from '../src/server/github.ts';

it('rejects a GitHub Pages plan when the Pages settings request fails', async () => {
  const tip = 'a'.repeat(40);
  const github = createShippingGitHub({ http: { async send({ request }) {
    const route = new URL(request.url).pathname;
    const body = route === '/user' ? { login: 'fixture' }
      : route === '/repos/fixture/site' ? { visibility: 'public', permissions: { push: true } }
      : route === '/repos/fixture/site/git/ref/heads/gh-pages' ? { object: { sha: tip } }
      : undefined;
    if (body) return { status: 200, headers: { 'content-type': 'application/json' }, bodyText: JSON.stringify(body) };
    expect(route).toBe('/repos/fixture/site/pages');
    return { status: 503, headers: {}, bodyText: '' };
  } } });
  const site = await github.pages('fixture/site', 'fixture-token', new AbortController().signal);

  await expect(site.inspect()).rejects.toThrow('Could not read the GitHub Pages settings.');
});
