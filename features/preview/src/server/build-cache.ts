import { randomUUID } from 'node:crypto';
import { redactSecrets } from '@jini-ai/core';
import type { ActiveLinkedExport, BuiltPreview, PreviewArtifact, PreviewBuildStatus, PreviewPlatform, PreviewRevision, PreviewView, ReactPreviewArtifact } from '../contract.ts';
import { ExpoWebExportFailure } from './expo-preview.ts';

type PendingBuild = { view: Promise<PreviewView>; forced: boolean; abort: AbortController; waiters: number };
type BuildEntry = {
  revisionId?: string; lastGood: PreviewView['artifact']; result?: PreviewView; pending?: PendingBuild; restored?: 'linked' | 'react';
  expoGeneration?: number; expoFailure?: { revision: PreviewRevision; error: string }; verifiedExpo?: PreviewRevision;
};

type Files = Record<string, string>;
type PreviewBuildHost = {
  signal: AbortSignal;
  validateApp: (id: string) => void;
  pendingWrite: (id: string) => Promise<unknown> | undefined;
  readSource: (id: string, signal: AbortSignal) => Promise<{ files: Files; platform: PreviewPlatform; revision: PreviewRevision }>;
  onChanged: (id: string) => void;
  waitForWork: <T>(work: Promise<T>, signal: AbortSignal) => Promise<T>;
};
type PreviewCompiler = {
  build: (id: string, platform: PreviewPlatform, files: Files, signal: AbortSignal) => Promise<BuiltPreview>;
  assertExpoInstalled: () => Promise<void>;
  isSetupRequired: (error: unknown) => error is Error;
  redactBuildDiagnostic: (message: string) => string;
  lastGoodExpo: (id: string) => Promise<{ key: string; url: string; revision: PreviewRevision } | undefined>;
};

export function createPreviewBuildCache(host: PreviewBuildHost, preview: PreviewCompiler) {
  const builds = new Map<string, BuildEntry>();
  const lastBuilds = new Map<string, PreviewBuildStatus>();
  const linkedExports = new WeakMap<PreviewArtifact, ActiveLinkedExport>();

  function buildEntry(id: string) {
    const entry = builds.get(id) ?? { lastGood: null };
    builds.delete(id);
    builds.set(id, entry);
    // One result and one last good artifact per recent app. Active builds finish before eviction.
    for (const [oldId, older] of builds) {
      if (builds.size <= 8) break;
      if (oldId !== id && !older.pending && !older.restored) builds.delete(oldId);
    }
    return entry;
  }

  function seedRestored(id: string, kind: NonNullable<BuildEntry['restored']>, seed: { error: string } | { artifact: PreviewArtifact }) {
    const result = 'error' in seed ? { artifact: null, error: seed.error } : { artifact: seed.artifact };
    const revisionId = result.artifact?.revision;
    builds.set(id, { result, lastGood: result.artifact, revisionId, restored: kind });
    lastBuilds.set(id, 'error' in seed ? { ok: false, revision: null, error: seed.error } : { ok: true, revision: seed.artifact.revision });
  }

  function build(id: string, platform: PreviewPlatform, files: Files, signal: AbortSignal) {
    const entry = builds.get(id);
    if (entry?.restored === 'linked' && entry.result?.error) throw new Error(entry.result.error);
    return preview.build(id, platform, files, signal);
  }

  async function rememberBuild(id: string, revision: PreviewRevision, output: BuiltPreview) {
    const entry = buildEntry(id);
    const key = randomUUID();
    const before = entry.lastGood;
    entry.verifiedExpo = undefined;
    lastBuilds.set(id, { revision: revision.revisionId, ok: true });
    if (output.reservation && !await output.reservation.activate(revision)) {
      if (!output.reservation.webUrl) {
        const newer = await preview.lastGoodExpo(id);
        entry.lastGood = newer ? { key: newer.key, expoUrl: newer.url, revision: newer.revision.revisionId } : null;
        entry.revisionId = newer?.revision.revisionId;
      }
    } else {
      const pair = output.reservation;
      entry.lastGood = pair?.webUrl ? {
        key, expoUrl: pair.url, webUrl: pair.webUrl, revision: revision.revisionId,
        nativeCommand: 'EXPO_PUBLIC_BOARD_API=' + pair.api + ' npm run ios',
      } : pair ? { key, expoUrl: pair.url, revision: revision.revisionId }
        : output.preview ? { key, html: output.preview, revision: revision.revisionId } : null;
      entry.revisionId = revision.revisionId;
      if (pair && !pair.webUrl) {
        entry.expoGeneration = revision.generation;
        entry.verifiedExpo = revision;
        entry.expoFailure = undefined;
      }
      if (pair?.linked && entry.lastGood) linkedExports.set(entry.lastGood, { ...pair.linked, revision: revision.revisionId });
      entry.restored = undefined;
    }
    entry.result = { artifact: entry.lastGood };
    if (before || entry.lastGood) host.onChanged(id);
    return entry.result;
  }

  function rememberBuildFailure(id: string, revision: string | null, error: unknown) {
    if (preview.isSetupRequired(error)) return;
    const message = error instanceof Error ? error.message : 'The build failed.';
    const clean = redactSecrets({ input: message }).slice(0, 2000);
    const diagnostic = error instanceof ExpoWebExportFailure ? preview.redactBuildDiagnostic(clean) : clean;
    lastBuilds.set(id, { revision, ok: false, error: diagnostic });
    return diagnostic;
  }

  async function generatePreview(id: string, entry: BuildEntry, force: boolean, signal: AbortSignal): Promise<PreviewView> {
    let output: BuiltPreview | undefined;
    try {
      const { files, platform, revision } = await host.readSource(id, signal);
      if (!entry.lastGood && platform === 'expo') {
        const good = await preview.lastGoodExpo(id);
        if (good) entry.lastGood = { key: good.key, expoUrl: good.url, revision: good.revision.revisionId };
      }
      if (platform === 'expo') await preview.assertExpoInstalled();
      if (!force && entry.revisionId === revision.revisionId && entry.result &&
          (platform !== 'expo' || entry.expoGeneration === revision.generation)) return entry.result;
      try {
        output = await build(id, platform, files, signal);
        signal.throwIfAborted();
        return await rememberBuild(id, revision, output);
      } catch (error) {
        signal.throwIfAborted();
        entry.revisionId = revision.revisionId;
        const diagnostic = rememberBuildFailure(id, revision.revisionId, error);
        if (platform === 'expo') {
          entry.expoGeneration = revision.generation;
          if (error instanceof ExpoWebExportFailure && diagnostic) {
            entry.expoFailure = { revision, error: diagnostic };
            return (entry.result = { artifact: entry.lastGood, error: diagnostic });
          }
        }
        throw error;
      }
    } catch (error) {
      await output?.reservation?.release();
      signal.throwIfAborted();
      if (preview.isSetupRequired(error)) return { artifact: entry.lastGood, error: error.message, needsExpoSdk: true };
      return (entry.result = { artifact: entry.lastGood, error: (error as Error).message });
    }
  }

  /** Both windows share a build. Cancel it only after its last waiter leaves. */
  async function readPreview(id: string, { force = false, signal = host.signal } = {}): Promise<PreviewView> {
    signal.throwIfAborted();
    host.validateApp(id);
    const entry = buildEntry(id);
    const active = entry.pending;
    if (active && (active.abort.signal.aborted || (force && !active.forced))) {
      await host.waitForWork(active.view.catch(() => {}), signal);
      return readPreview(id, { force, signal });
    }
    const writing = host.pendingWrite(id);
    if (writing && !active) {
      await host.waitForWork(writing.catch(() => {}), signal);
      return readPreview(id, { force, signal });
    }
    if (!active && entry.restored && entry.result && (!force || entry.restored === 'linked' && entry.result.error)) return entry.result;
    if (force) entry.restored = undefined;
    const pending = active ?? (() => {
      const abort = new AbortController();
      const workSignal = AbortSignal.any([abort.signal, host.signal]);
      const view = generatePreview(id, entry, force, workSignal).finally(() => { entry.pending = undefined; });
      return (entry.pending = { view, forced: force, abort, waiters: 0 });
    })();
    pending.waiters++;
    try { return await host.waitForWork(pending.view, signal); }
    finally { if (--pending.waiters === 0 && entry.pending === pending) pending.abort.abort(); }
  }

  return {
    build, readPreview, rememberBuild, rememberBuildFailure,
    seedLinked(id: string, seed: { error: string } | { artifact: PreviewArtifact; record: ActiveLinkedExport }) {
      seedRestored(id, 'linked', seed);
      if ('record' in seed) linkedExports.set(seed.artifact, seed.record);
    },
    seedReact(id: string, seed: ReactPreviewArtifact | { error: string }) {
      seedRestored(id, 'react', 'error' in seed ? seed : { artifact: seed });
    },
    clearReactRestore(id: string) {
      if (builds.get(id)?.restored === 'react') { builds.delete(id); lastBuilds.delete(id); }
    },
    linkedMarker: (artifact: PreviewArtifact) => linkedExports.get(artifact),
    lastBuild: (id: string) => lastBuilds.get(id) ?? null,
    expoExportFailure: (id: string) => builds.get(id)?.expoFailure,
    verifiedExpoExport(id: string, view: PreviewView) {
      const entry = builds.get(id);
      return entry?.result === view && !view.error && !view.needsExpoSdk ? entry.verifiedExpo : undefined;
    },
    pendingBuild: (id: string) => builds.get(id)?.pending?.view,
    pendingBuilds: () => [...builds.values()].flatMap(entry => entry.pending ? [entry.pending.view] : []),
    sourceChanged(id: string) {
      const entry = builds.get(id);
      if (entry?.restored && (entry.restored === 'react' || !entry.result?.error)) {
        entry.result = undefined;
        entry.restored = undefined;
      }
    },
    invalidate(id: string) { buildEntry(id).result = undefined; },
    evict(id: string) { builds.delete(id); lastBuilds.delete(id); },
  };
}
