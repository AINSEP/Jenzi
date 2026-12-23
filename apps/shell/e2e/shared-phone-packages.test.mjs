import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createProjects } from '../server/projects.ts';
import { workspaceScaffold } from '../server/composition/slices/apps.ts';
import { expoFacesFiles } from '../server/starter.ts';

// The shared Expo SDK as the phone preview reports it.
const sdk = { 'expo-camera': '~58.0.1', 'expo-font': '~58.0.2', 'expo-haptics': '~58.0.3', 'expo-router': '~58.0.34', 'expo-sensors': '~58.0.4' };

test('a GitHub push and a phone ZIP declare the shared packages the app uses and keep the owner’s versions', async t => {
  const app = await mkdtemp(join(tmpdir(), 'jenzi-shared-packages-'));
  const files = join(app, 'files');
  const projects = createProjects({ scaffold: workspaceScaffold, location: () => app, root: async () => files, summary: async () => ({ platform: 'expo' }) },
    () => ({
      isLinkedScaffold: () => false, isLinkedSourcePath: () => false,
      pendingBuild: () => undefined, pendingBuilds: () => [], close: async () => {}, sourceChanged: () => {}, forgetPhone: () => {},
      sharedPackages: async () => sdk,
      sharedRequirements: async names => Object.fromEntries(names.filter(name => Object.hasOwn(sdk, name)).map(name => [name, sdk[name]])),
    }), () => {});
  t.after(async () => {
    try { await projects.close(); }
    finally { await rm(app, { recursive: true, force: true }); }
  });
  const root = JSON.parse(expoFacesFiles['package.json']);
  root.dependencies['expo-haptics'] = '1.0.0';
  const saved = { ...expoFacesFiles, 'package.json': JSON.stringify(root),
    'mobile/package.json': JSON.stringify({ private: true, main: 'expo-router/entry' }),
    'mobile/app.json': JSON.stringify({ expo: { name: 'Demo', slug: 'demo', plugins: [['expo-font', {}]] } }),
    'mobile/app/index.tsx': "import 'expo-camera';\nimport 'expo-haptics';\nexport default function Home() { return null; }\n" };
  for (const [path, text] of Object.entries(saved)) {
    await mkdir(dirname(join(files, path)), { recursive: true });
    await writeFile(join(files, path), text);
  }
  for (const purpose of ['github-source', 'source-zip']) {
    const exported = (await projects.readShippingSource('fixture', new AbortController().signal, purpose)).files;
    const shared = JSON.parse(exported['package.json']).dependencies;
    assert.equal(shared['expo-camera'], sdk['expo-camera'], purpose);
    assert.equal(shared['expo-font'], sdk['expo-font'], purpose);
    assert.equal(shared['expo-router'], sdk['expo-router'], purpose);
    assert.equal(shared['expo-haptics'], '1.0.0', purpose);
    assert.equal(shared['expo-sensors'], undefined, purpose);
    assert.equal(JSON.parse(exported['mobile/package.json']).dependencies['expo-haptics'], undefined, purpose);
  }
});
