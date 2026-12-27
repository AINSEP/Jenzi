import { PhoneBundleError } from './expo-phone-lan.ts';
import { randomUUID } from 'node:crypto';
import { redactSecrets } from '@jini-ai/core';
import type { ActiveLinkedExport, BuiltPreview, PreviewArtifact, PreviewBuildStatus, PreviewPlatform, PreviewRevision, PreviewView, ReactPreviewArtifact } from '../contract.ts';

type PendingBuild = { view: Promise<PreviewView>; forced: boolean; abort: AbortController; waiters: number };
type BuildEntry = {
  revisionId?: string; lastGood: PreviewView['artifact']; result?: PreviewView; pending?: PendingBuild; restored?: 'linked' | 'react';
};

type Files = Record<string, string>;
type AssetBytes = Record<string, Uint8Array>;
type PreviewBuildHost = {
  signal: AbortSignal;
  validateApp: (id: string) => void;
  pendingWrite: (id: string) => Promise<unknown> | undefined;
  /** `needsAssetBytes` is asked with the revision being read. A reused build needs none of them. */
  readSource: (id: string, signal: AbortSignal, needsAssetBytes?: (revisionId: string) => boolean) => Promise<{ files: Files; platform: PreviewPlatform; revision: PreviewRevision; assetBytes?: AssetBytes; skipped?: PreviewView['skipped'] }>;
  onChanged: (id: string) => void;
  waitForWork: <T>(work: Promise<T>, signal: AbortSignal) => Promise<T>;
  /** The same error, or a clearer one when the app imports a file that was left out. */
  explainFailure?: (failure: { error: unknown; files: Files; assets?: AssetBytes; skipped?: PreviewView['skipped'] }) => Promise<unknown>;
};
type PreviewCompiler = {
  faces: (platform: PreviewPlatform, files: Files) => { web: boolean; mobile: boolean };
  invalidSource?: (error: unknown) => boolean;
  restoredMobile?: (id: string) => Promise<boolean>;
  build: (id: string, platform: PreviewPlatform, files: Files, signal: AbortSignal, assetBytes?: AssetBytes, assetRevision?: string) => Promise<BuiltPreview>;
  assertExpoInstalled: () => Promise<void>;
  /** Whether a Both app's phone face has its approved Expo download. Its Web face builds without it. */
  linkedPhoneInstalled: () => Promise<boolean>;
  isSetupRequired: (error: unknown) => error is Error;
};

export function createPreviewBuildCache(host: PreviewBuildHost, preview: PreviewCompiler) {
  // Web artifacts and checked phone source have different lifetimes. Never cache a Metro URL after its lease ends.
  const builds = new Map<string, BuildEntry>();
  const phones = new Map<string, { revision: string; files: Files; assetBytes?: Record<string, Uint8Array> }>();
  const phoneBuilds = new Map<string, PreviewBuildStatus>();
  function rememberPhone(id: string, revision: string, files: Files, assetBytes?: Record<string, Uint8Array>) {
    phones.delete(id);
    phones.set(id, { revision, files, assetBytes });
    phoneBuilds.set(id, { ok: true, revision });
    for (const oldId of phones.keys()) {
      if (phones.size <= 8) break;
      phones.delete(oldId);
    }
  }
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

  function build(id: string, platform: PreviewPlatform, files: Files, signal: AbortSignal, assetBytes?: AssetBytes, assetRevision?: string) {
    const entry = builds.get(id);
    if (entry?.restored === 'linked' && entry.result?.error) throw new Error(entry.result.error);
    return preview.build(id, platform, files, signal, assetBytes, assetRevision);
  }

  async function rememberBuild(id: string, revision: PreviewRevision, output: BuiltPreview) {
    const entry = buildEntry(id);
    const key = randomUUID();
    const before = entry.lastGood;
    lastBuilds.set(id, { revision: revision.revisionId, ok: true });
    // A linked export superseded by a newer published revision leaves the current result in place.
    if (!output.reservation || await output.reservation.activate(revision)) {
      const linked = output.reservation;
      entry.lastGood = linked ? {
        key, webUrl: linked.webUrl, revision: revision.revisionId, nativeCommand: 'EXPO_PUBLIC_BOARD_API=' + linked.api + ' npm run ios',
      } : output.preview ? { key, html: output.preview, revision: revision.revisionId } : null;
      entry.revisionId = revision.revisionId;
      if (linked && entry.lastGood) linkedExports.set(entry.lastGood, { ...linked.linked, revision: revision.revisionId });
      entry.restored = undefined;
    }
    entry.result = { artifact: entry.lastGood };
    if (before || entry.lastGood) host.onChanged(id);
    return entry.result;
  }

  function rememberBuildFailure(id: string, revision: string | null, error: unknown, face: 'web' | 'mobile' = 'web') {
    if (preview.isSetupRequired(error)) return;
    const message = error instanceof Error ? error.message : 'The build failed.';
    (face === 'mobile' ? phoneBuilds : lastBuilds).set(id, { revision, ok: false, ...(error instanceof PhoneBundleError && { bundleFailure: true }), error: redactSecrets({ input: message }).slice(0, 2000) });
  }

  function rememberPreviewFailure(id: string, entry: BuildEntry, revisionId: string, error: unknown) {
    // Setup is transient. Advancing the cache key here would pair it with the previous result.
    if (preview.isSetupRequired(error)) return;
    entry.revisionId = revisionId;
    rememberBuildFailure(id, revisionId, error);
  }

  /** A Both app's Web face can be ready while the Phone tab still needs to start the Expo download. */
  async function withPhoneSetup(platform: PreviewPlatform | undefined, view: PreviewView): Promise<PreviewView> {
    if (!platform || view.needsExpoSdk) return view;
    if (platform === 'linked') return await preview.linkedPhoneInstalled() ? view : { ...view, needsExpoSdk: true };
    try { await preview.assertExpoInstalled(); return view; }
    catch (error) {
      if (!preview.isSetupRequired(error)) throw error;
      return { ...view, needsExpoSdk: true };
    }
  }

  async function generatePreview(id: string, entry: BuildEntry, force: boolean, signal: AbortSignal): Promise<PreviewView> {
    let output: BuiltPreview | undefined;
    let phone: PreviewPlatform | undefined;
    let skipped: PreviewView['skipped'];
    try {
      // The result this read can reuse, chosen with the revision so the bytes and the decision cannot disagree.
      let reused: BuildEntry['result'];
      const source = await host.readSource(id, signal, revisionId => {
        reused = !force && entry.revisionId === revisionId ? entry.result : undefined;
        return !reused;
      });
      skipped = source.skipped;
      const { files, revision } = source;
      const { platform } = source;
      const faces = preview.faces(platform, files);
      if (faces.mobile) phone = platform;
      if (!faces.web) {
        await preview.assertExpoInstalled();
        return { artifact: null, ...(skipped && { skipped }) };
      }
      if (reused) return await withPhoneSetup(phone, { ...reused, ...(skipped && { skipped }) });
      try {
        output = await build(id, platform, files, signal, source.assetBytes, revision.revisionId);
        signal.throwIfAborted();
        return await withPhoneSetup(phone, { ...await rememberBuild(id, revision, output), ...(skipped && { skipped }) });
      } catch (cause) {
        signal.throwIfAborted();
        const error = host.explainFailure ? await host.explainFailure({ error: cause, files, assets: source.assetBytes, skipped }) : cause;
        rememberPreviewFailure(id, entry, revision.revisionId, error);
        throw error;
      }
    } catch (error) {
      await output?.reservation?.release().catch(cleanup => console.error('Could not release the preview build.', cleanup));
      signal.throwIfAborted();
      if (preview.invalidSource?.(error)) throw error;
      if (preview.isSetupRequired(error)) return { artifact: null, error: error.message, needsExpoSdk: true, needsExpoSdkToShow: true, ...(skipped && { skipped }) };
      return await withPhoneSetup(phone, { ...(entry.result = { artifact: entry.lastGood, error: (error as Error).message }), ...(skipped && { skipped }) });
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
    if (!active && entry.restored && entry.result && (!force || entry.restored === 'linked' && entry.result.error)) {
      const phone = entry.restored === 'linked' ? 'linked' : await preview.restoredMobile?.(id) ? 'expo' : undefined;
      return await withPhoneSetup(phone, entry.result);
    }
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
    build, readPreview, rememberBuild, rememberBuildFailure, isSetupRequired: preview.isSetupRequired,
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
    rememberPhone, lastPhone: (id: string) => phones.get(id),
    lastBuild: (id: string, face: 'web' | 'mobile' = 'web') => (face === 'mobile' ? phoneBuilds : lastBuilds).get(id) ?? null,
    forgetPhone(id: string) { phones.delete(id); phoneBuilds.delete(id); },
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
    evict(id: string) { builds.delete(id); lastBuilds.delete(id); phones.delete(id); phoneBuilds.delete(id); },
  };
}
