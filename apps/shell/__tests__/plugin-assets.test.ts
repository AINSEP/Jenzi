import { expect, it } from 'vitest';
import { createPluginAssetMounts } from '../server/plugin-assets.ts';

it('limits an opaque frame to its declared assets for one Jini bootstrap lifetime', () => {
  let now = 10;
  const mounts = createPluginAssetMounts(() => now);
  const issue = () => mounts.forPlugin('probe')({ id: 'main', entry: 'ui/index.html', files: ['ui/app.js'] });
  const entry = issue();
  const script = entry.replace('index.html', 'app.js');
  expect(mounts.resolve(entry, 'entry')).toBe('/api/plugin-assets/probe/main/ui/index.html');
  expect(mounts.resolve(script, 'module')).toBe('/api/plugin-assets/probe/main/ui/app.js');
  for (const denied of [
    entry, script.replace('/probe/', '/other/'), script.replace('/main/', '/other/'),
    script.replace('app.js', '../ui/app.js'), script.replace('app.js', '%2e%2e%2fui/app.js'),
    script.replace('app.js', 'private.js'), script.replace('app.js', 'action'),
    script.replace('/plugin-assets/', '/plugins/'),
  ]) expect(mounts.resolve(denied, 'module')).toBeUndefined();
  now += 60_000;
  expect(mounts.resolve(script, 'module')).toBeUndefined();
  const fresh = issue();
  mounts.revoke('probe');
  expect(mounts.resolve(fresh, 'entry')).toBeUndefined();
  const previous = issue();
  const pending = mounts.forPlugin('probe');
  mounts.reset();
  expect(mounts.resolve(previous, 'entry')).toBeUndefined();
  expect(() => pending({ id: 'main', entry: 'ui/index.html', files: [] })).toThrow();
});
