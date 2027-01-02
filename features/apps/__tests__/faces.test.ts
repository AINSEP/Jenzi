import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { appFaces, FacesManifestError, parseFacesManifest, platformFaces } from '../src/contract.ts';
import { createAppDirectory } from '../src/server/index.ts';

const both = { 'jenzi.json': '{"version":1,"faces":["web","mobile"]}', 'web/index.html': '', 'mobile/index.js': '', 'mobile/app.json': '{}' };

it('derives faces from the manifest and falls back only when absent', () => {
  for (const platform of ['react', 'expo', 'linked', 'vue'] as const) {
    expect(appFaces(platform, {})).toEqual(platformFaces(platform));
    expect(appFaces(platform, both)).toEqual({ web: true, mobile: true });
  }
});

it.each(['{', 'null', '{}', '{"version":2,"faces":["web"]}', '{"version":1,"faces":[]}',
  '{"version":1,"faces":["web","web"]}', '{"version":1,"faces":["phone"]}'])('rejects %s', text => {
  expect(() => appFaces('react', { ...both, 'jenzi.json': text })).toThrow(FacesManifestError);
});

it.each(['web/index.html', 'mobile/index.js'])('requires the declared entry %s', missing => {
  expect(() => parseFacesManifest({ text: both['jenzi.json'], entryExists: path => path !== missing })).toThrow(missing);
});

it('keeps a grown web app React, isolates a broken manifest, and still detects old Expo apps', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jenzi-faces-'));
  try {
    const starters = [both, { ...both, 'jenzi.json': '{' }, { 'mobile/app.json': '{}' }];
    const apps = createAppDirectory(root, { starters: { react: () => starters.shift()! }, invalid(message) { throw new Error(message); } });
    const grown = await apps.create('Starter', 'react');
    await apps.rename(grown.id, 'Both', new AbortController().signal);
    for (const name of ['Broken', 'Legacy']) await apps.create(name, 'react');
    expect(await apps.list()).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: grown.id, createdAt: grown.createdAt, name: 'Both', platform: 'react', faces: { web: true, mobile: true } }),
      expect.objectContaining({ name: 'Broken', platform: 'react', facesError: expect.stringContaining('jenzi.json') }),
      expect.objectContaining({ name: 'Legacy', platform: 'expo' }),
    ]));
  } finally { await rm(root, { recursive: true, force: true }); }
});

it('removes partially written starter files when creating an app fails', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jenzi-create-'));
  try {
    const apps = createAppDirectory(root, {
      starters: { react: () => ({ 'src': 'first starter file', 'src/index.ts': 'second starter file' }) },
      invalid(message) { throw new Error(message); },
    });

    await expect(apps.create('Broken starter', 'react')).rejects.toMatchObject({ code: 'EEXIST' });
    expect(await readdir(root)).toEqual([]);
    expect(await apps.list()).toEqual([]);
    const retry = await apps.create('Broken starter', 'react', { starter: { 'src/index.ts': 'recovered' } });
    expect(await apps.list()).toMatchObject([{ id: retry.id, name: 'Broken starter' }]);
    expect(await readFile(join(root, retry.id, 'files', 'src/index.ts'), 'utf8')).toBe('recovered');
  } finally { await rm(root, { recursive: true, force: true }); }
});
