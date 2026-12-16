import { describe, expect, it } from 'vitest';
import { pagesArtifact } from '../src/server/pages-artifact.ts';
import { cloudflareHost, unavailable } from '../src/server/cloudflare.ts';

const token = 'synthetic-shipping-value';
const app = { script: 'document.getElementById("root").textContent="Hello";', style: 'body{color:navy}' };
const saved = (version = '19.3.0') => ({ files: { 'package.json': JSON.stringify({ dependencies: { react: version } }),
  'web/src/main.jsx': 'export default 1;' }, revision: 'saved', assets: app });

describe('public React web artifacts', () => {
  it('preserves a public compiled asset above 4 MiB and still checks its tail for credentials', () => {
    const script = '/*' + 'public catalog '.repeat(280_000) + '*/' + app.script;
    const compile = (tail: string) => pagesArtifact('app', { ...saved(), assets: { ...app, script: script + tail } }, token);
    const scriptFile = compile('').report('out').assets.succeeded.find(file => file.outputFile === 'app.js');
    expect(scriptFile?.data.toString() === script).toBe(true);
    expect(() => compile(token)).toThrow(/public web build/);
  });
  it('freezes a deterministic executable artifact, pins and proof independently from the Preview wrapper', () => {
    const first = pagesArtifact('app', saved(), token);
    expect(first.digest).toEqual(pagesArtifact('app', saved(), token).digest);
    const changed = pagesArtifact('app', saved('19.2.0'), token);
    expect(changed.dependencyDigest).not.toEqual(first.dependencyDigest);
    expect(changed.digest).not.toEqual(first.digest);
    expect(pagesArtifact('app', { ...saved(), assets: { ...app, script: 'alert(1)' } }, token).digest).not.toEqual(first.digest);
    const report = first.report('out');
    const html = report.routes.succeeded[0]!.data.toString();
    expect(html).toContain('<script defer src="./app.js"></script>');
    expect(html).toContain('href="./app.css"');
    expect(html).not.toMatch(/__jenzi|x-jenzi-preview|data-jenzi-entry|localStorage|postMessage/);
    expect(report.assets.succeeded.map(row => [row.outputFile, row.data.toString()])).toEqual([
      ['app.js', app.script], ['app.css', app.style], ['jenzi-proof.txt', first.digest],
    ]);
  });
  it.each([token, 'file:///tmp/private.txt', '/Users/owner/work', 'http://127.0.0.1:5530/', 'http://localhost/',
    '__jenziPreviewRenderFault', 'data-jenzi-entry', 'VITE_BOARD_API', 'application/x-jenzi-preview'])('refuses private output %s', leak => {
    for (const key of ['script', 'style']) {
      expect(() => pagesArtifact('app', { ...saved(), assets: { ...app, [key]: leak } }, token)).toThrow(/public web build/);
    }
  });
  it('gates the real transport before a write can reach even an injected HTTP client', async () => {
    let calls = 0;
    const kit = cloudflareHost({ http: { send: async () => { calls++; throw new Error('Unexpected request'); } } },
      new AbortController().signal);
    await expect(kit.fetch('https://api.cloudflare.com/client/v4/pages/assets/upload', { method: 'POST', redirect: 'error' },
      { timeoutMs: 1000 })).rejects.toThrow(unavailable);
    expect(calls).toBe(0);
  });
});
