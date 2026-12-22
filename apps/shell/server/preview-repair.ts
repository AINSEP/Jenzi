import { randomUUID } from 'node:crypto';
import type { PreviewRepairState, WorkspaceSource } from '../src/shared/contracts.ts';
import { plainPreviewMessage } from '../src/shared/preview-errors.mjs';

export type RepairDiagnostic = { phase: 'build' | 'runtime'; kind: string; message: string };
type RepairRevision = WorkspaceSource['revision'];
export type PreviewRepairTurn = { platform: WorkspaceSource['platform']; revision: RepairRevision; diagnostic: RepairDiagnostic; writeAttempted?: true; writtenRevision?: RepairRevision };
type Candidate = { revision: RepairRevision; frameKey?: string; diagnostic: RepairDiagnostic };
type Offer = { token: string; key: string };
type Episode = { windowId: string; revision: RepairRevision; active: boolean };

export const sameRepairRevision = (left: RepairRevision, right: RepairRevision) =>
  left.revisionId === right.revisionId && left.generation === right.generation;

// Process-local, like the preview leases and build diagnostics it depends on.
export function createPreviewRepairs() {
  const episodes = new Map<string, Episode>();
  const offers = new Map<string, Offer>();
  // Renewing the lease does not change a saved build failure or the iframe already showing it.
  // Runtime offers still expire when the actual reporting frame is replaced.
  const keyOf = ({ revision, frameKey, diagnostic }: Candidate) =>
    JSON.stringify([revision.revisionId, revision.generation, diagnostic.phase, diagnostic.kind, diagnostic.message.replace(/\s+/g, ' ').trim(), frameKey]);
  const matches = (id: string, revision: RepairRevision) => {
    const episode = episodes.get(id);
    return episode && (episode.active || sameRepairRevision(episode.revision, revision)) ? episode : undefined;
  };

  return {
    state(id: string, viewId: string, windowId: string, revision: RepairRevision, candidate: Candidate | undefined,
      observed: boolean): PreviewRepairState {
      const episode = matches(id, revision);
      if (!candidate || episode) offers.delete(viewId);
      if (episode) {
        if (candidate) return { diagnostic: plainPreviewMessage(candidate.diagnostic.message), outcome: episode.active ? 'running' : 'stopped' };
        if (episode.windowId === windowId) {
          if (episode.active) return { outcome: 'running' };
          if (!observed) return { outcome: 'unverified' };
        }
        // Keep the consumed revision even after bounded verification. A late error on the same
        // revision must not rearm it. No UI notice remains when the matching frame looks healthy.
        return {};
      }
      if (!candidate) return {};
      const key = keyOf(candidate);
      const previous = offers.get(viewId);
      const offer = previous?.key === key ? previous : { key, token: randomUUID() };
      offers.set(viewId, offer);
      return { offer: offer.token, diagnostic: plainPreviewMessage(candidate.diagnostic.message) };
    },
    // No awaits between compare and consume. Every racing request must pass this same latch.
    admit(id: string, viewId: string, windowId: string, token: string, candidate: Candidate) {
      const offer = offers.get(viewId);
      if (matches(id, candidate.revision) || offer?.token !== token || offer.key !== keyOf(candidate)) return;
      const episode = { windowId, revision: candidate.revision, active: true };
      episodes.set(id, episode);
      offers.delete(viewId);
      return (finalRevision?: RepairRevision) => {
        episode.revision = finalRevision ?? episode.revision;
        episode.active = false;
      };
    },
    closeView(viewId: string) { offers.delete(viewId); },
  };
}
