import { useCallback, useEffect, useRef, useState } from 'react';
import { useDebouncedHtmlPreview } from '@jini-ai/ui/admin-widgets';
import { invoke } from '../../shared/api';
import type { PreviewView } from '../../shared/contracts';

/** Reconcile on saves, explicit builds or refreshes, and reconnects. */
export function usePreviewChanges(id: string) {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const source = new EventSource(`/api/preview/changes?app=${encodeURIComponent(id)}`);
    source.onmessage = () => setRevision((current) => current + 1);
    return () => source.close();
  }, [id]);
  return revision;
}

/** Reuse Jini's debounce and stale-response guard for both HTML and Expo artifacts. */
export function useLivePreview(id: string, revision: number) {
  const lastGood = useRef<PreviewView['artifact']>(null);
  const render = useCallback(async (_input: { source: string }, { signal }: { signal: AbortSignal }) => {
    const view = await invoke('workspace.preview', { id }, signal);
    signal.throwIfAborted();
    // An open view keeps its own last render even if the host evicts an inactive build-cache entry.
    if (!view.error || view.artifact) lastGood.current = view.artifact;
    return JSON.stringify({ ...view, artifact: lastGood.current });
  }, [id]);
  const preview = useDebouncedHtmlPreview({ source: id, render }, { revision: String(revision), delayMs: 300 });
  const view: PreviewView = preview.document ? JSON.parse(preview.document) : { artifact: null };
  return { ...view, error: preview.loading ? undefined : preview.error ?? view.error, updating: preview.loading };
}
