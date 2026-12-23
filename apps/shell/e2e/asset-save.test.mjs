import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import * as vibecoding from '@jini-ai/vibecoding/node';

// Real project storage, with one injected fault: reading a revision back fails once a save has committed.
let failReadAfterCommit = false;
mock.module('@jini-ai/vibecoding/node', { namedExports: { ...vibecoding, openFileTreeProject: async (...args) => {
  const project = await vibecoding.openFileTreeProject(...args);
  let committed = false;
  return { ...project,
    applyTurn: async (...input) => { const result = await project.applyTurn(...input); committed = true; return result; },
    readRevision: async (...input) => {
      if (failReadAfterCommit && committed) throw new Error('Injected read failure after commit.');
      return project.readRevision(...input);
    } };
} } });
const { createProjects } = await import('../server/projects.ts');
const { workspaceScaffold } = await import('../server/composition/slices/apps.ts');

async function fixture(t) {
  const app = await mkdtemp(join(tmpdir(), 'jenzi-asset-save-'));
  const files = join(app, 'files');
  await mkdir(files);
  const projects = createProjects({ scaffold: workspaceScaffold, location: () => app, root: async () => files, summary: async () => ({ platform: 'react' }) },
    () => ({
      isLinkedScaffold: () => false, isLinkedSourcePath: () => false,
      pendingBuild: () => undefined, pendingBuilds: () => [], close: async () => {}, sourceChanged: () => {}, forgetPhone: () => {},
      sharedPackages: async () => ({}), sharedRequirements: async () => ({}),
      build: async () => ({ preview: null }), rememberBuild: async () => ({ artifact: null }),
    }), () => {});
  t.after(async () => {
    try { await projects.close(); }
    finally { await rm(app, { recursive: true, force: true }); }
  });
  return { files, projects, signal: new AbortController().signal };
}

test('a saved asset is reported saved without reading the revision back, with the same facts a fresh read gives', async t => {
  const { files, projects, signal } = await fixture(t);
  const before = await projects.readSource('fixture', signal);
  const turn = projects.beginTurn('fixture', before, await realpath(files));
  const binary = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  // A byte order mark and a two-byte character: size counts bytes, not characters.
  const svg = Buffer.from('\ufeff<svg xmlns="http://www.w3.org/2000/svg"><title>café</title></svg>');

  failReadAfterCommit = true;
  const saved = await projects.update({ id: 'fixture', expectedRevision: before.revision, signal, turnId: turn.turnId,
    patch: { 'web/src/main.jsx': "document.title = 'Saved';" },
    assetPatch: { 'assets/photo.jpg': binary, 'assets/logo.svg': svg } });
  failReadAfterCommit = false;

  const finished = await projects.finishTurn('fixture', turn.turnId, signal);
  assert.ok(finished.changes.some(({ path }) => path === 'web/src/main.jsx'));
  assert.ok(!finished.untrackedNativeEdit);
  const fresh = await projects.readSource('fixture', signal);
  assert.deepEqual(saved.assets, fresh.assets);
  assert.equal(saved.assets['assets/logo.svg'].size, svg.byteLength);
});
