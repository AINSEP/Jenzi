import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { withFileLock, writeJsonFileAtomicAsync } from '@jini-ai/platform/fs';
import { appFaces, faceEntryFiles, facesManifestPath, FacesManifestError, type AppFaces, appIdPattern, type AppPlatform, type AppSummary } from '../contract.ts';

type Starter = Record<string, string>;

async function writeStarter(root: string, files: Starter) {
  for (const [path, content] of Object.entries(files)) {
    const target = join(root, path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, content, { flag: 'wx' });
  }
}

async function readFaces(filesDir: string, platform: AppPlatform): Promise<{ present: boolean; faces?: AppFaces; facesError?: string }> {
  let text: string;
  try {
    const path = join(filesDir, facesManifestPath);
    const info = await lstat(path);
    if (!info.isFile() || info.size > 64_000) return { present: true, facesError: 'Invalid jenzi.json file.' };
    text = await readFile(path, 'utf8');
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { present: false };
    return { present: true, facesError: 'Jenzi could not read this app’s jenzi.json.' };
  }
  const entries: Record<string, string> = { [facesManifestPath]: text };
  try {
    for (const path of Object.values(faceEntryFiles)) {
      const info = await lstat(join(filesDir, path)).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return undefined;
        throw error;
      });
      if (info?.isFile()) entries[path] = '';
    }
    return { present: true, faces: appFaces(platform, entries) };
  } catch (error) {
    return { present: true, facesError: error instanceof FacesManifestError ? error.message : 'Jenzi could not read this app’s faces.' };
  }
}

export function createAppDirectory(dataDir: string, { starters, invalid, slugify }: {
  starters: Partial<Record<AppPlatform, () => Starter | Promise<Starter>>>; invalid: (message: string) => never;
  slugify?: (name: string) => string;
}) {
  const slugPath = join(dataDir, '.jenzi-app-slugs.json');
  async function readSlugs(): Promise<Record<string, string>> {
    if (!slugify) return {};
    return JSON.parse(await readFile(slugPath, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '{}';
      throw error;
    }));
  }

  function attachSlug(app: AppSummary, slugs: Record<string, string>): AppSummary {
    return slugs[app.id] ? { ...app, slug: slugs[app.id] } : app;
  }

  async function registerSlugs(apps: AppSummary[]) {
    if (!slugify || apps.length === 0) return {};
    const saved = await readSlugs();
    if (apps.every(app => saved[app.id])) return saved;
    return withFileLock({ lockPath: slugPath + '.lock', async run() {
      const slugs = await readSlugs();
      // Reserve an alias for its app ID through Trash and restore. An old bookmark
      // must never open a different app that happens to have the same name.
      const taken = new Set(Object.values(slugs));
      for (const app of apps) {
        if (slugs[app.id]) continue;
        const candidate = slugify(app.name);
        const base = appIdPattern.test(candidate) ? 'app-' + candidate : candidate || 'app';
        let slug = base;
        for (let index = 2; taken.has(slug); index++) slug = base + '-' + index;
        slugs[app.id] = slug;
        taken.add(slug);
      }
      await writeJsonFileAtomicAsync({ filePath: slugPath, data: slugs });
      return slugs;
    } });
  }

  function location(id: string) {
    if (!appIdPattern.test(id)) throw new Error('Invalid app ID.');
    return join(dataDir, id);
  }

  async function readSummary(id: string): Promise<AppSummary> {
    const app = JSON.parse(await readFile(join(location(id), 'app.json'), 'utf8')) as AppSummary;
    app.platform ??= 'react';
    const { present, faces, facesError } = await readFaces(join(location(id), 'files'), app.platform);
    if (present) return { ...app, faces, facesError };
    if (app.platform === 'linked' || app.platform === 'vue') return app;
    // A Mobile app made since slice 2b keeps its manifest in mobile/ (spec web-mobile-both).
    const manifests = await Promise.all([['app.json'], ['mobile', 'app.json']].map(path =>
      lstat(join(location(id), 'files', ...path)).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      })));
    return { ...app, platform: manifests.some(stat => stat?.isFile()) ? 'expo' : app.platform ?? 'react' };
  }

  async function summary(id: string): Promise<AppSummary> {
    return attachSlug(await readSummary(id), await readSlugs());
  }

  async function list(): Promise<AppSummary[]> {
    await mkdir(dataDir, { recursive: true });
    const entries = await readdir(dataDir, { withFileTypes: true });
    const apps: AppSummary[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !appIdPattern.test(entry.name)) continue;
      try {
        apps.push(await readSummary(entry.name));
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
      }
    }
    const slugs = await registerSlugs([...apps].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)));
    return apps.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(app => attachSlug(app, slugs));
  }

  async function create(name: string, platform: AppPlatform,
    initialize?: ((id: string, root: string) => Promise<void>) | { starter: Starter }): Promise<AppSummary> {
    const app = { id: randomUUID(), name, platform, createdAt: new Date().toISOString() };
    const directory = location(app.id);
    if (initialize) {
      // Only this exclusive reservation can be discarded. The directory stays invisible to list/find until app.json commits.
      await mkdir(dataDir, { recursive: true });
      await mkdir(directory);
      try {
        const root = join(directory, 'files');
        await mkdir(root);
        if (typeof initialize === 'function') await initialize(app.id, root);
        else await writeStarter(root, initialize.starter);
        return await publishApp(directory, app);
      } catch (error) {
        await rm(directory, { recursive: true, force: true });
        throw error;
      }
    }
    await mkdir(directory, { recursive: true });
    const provisionStarter = starters[platform];
    if (provisionStarter) await writeStarter(join(directory, 'files'), await provisionStarter());
    return publishApp(directory, app);
  }

  async function publishApp(directory: string, app: AppSummary) {
    const slugs = await registerSlugs([app]);
    await writeJsonFileAtomicAsync({ filePath: join(directory, 'app.json'), data: app });
    return attachSlug(app, slugs);
  }

  async function updateMetadata(id: string, patch: { name: string } | { platform: AppPlatform }, signal: AbortSignal) {
    const filePath = join(location(id), 'app.json');
    await withFileLock({ lockPath: filePath + '.lock', run: async () => {
      signal.throwIfAborted();
      const saved = JSON.parse(await readFile(filePath, 'utf8')) as AppSummary;
      await writeJsonFileAtomicAsync({ filePath, data: { ...saved, ...patch } });
    } });
    return summary(id);
  }

  const rename = (id: string, name: string, signal: AbortSignal) => updateMetadata(id, { name }, signal);
  const setPlatform = (id: string, platform: AppPlatform, signal: AbortSignal) => updateMetadata(id, { platform }, signal);

  async function root(id: string) {
    const directory = location(id);
    await readFile(join(directory, 'app.json'), 'utf8');
    const filesDir = join(directory, 'files');
    await mkdir(filesDir, { recursive: true });
    return filesDir;
  }

  async function find(value: unknown) {
    if (typeof value !== 'string' || !appIdPattern.test(value)) return invalid('Invalid app ID.');
    return summary(value).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return invalid('App not found.');
      throw error;
    });
  }

  async function open({ appId, id }: { appId?: unknown; id?: unknown }, current?: string) {
    if (id !== undefined && appId !== undefined && id !== appId) return invalid('Provide only one app ID.');
    return find(appId ?? id ?? current);
  }

  return { location, summary, list, create, rename, setPlatform, root, find, open };
}
