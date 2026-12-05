import { useCallback, useEffect, useRef, useState } from 'react';
import { useDebouncedHtmlPreview } from '@jini-ai/ui/admin-widgets';
import { invoke } from '../../shared/api';
import type { PreviewView } from '../../shared/contracts';

/** The host sends only a save notification. Reconnects also invalidate the current view. */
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
  const [manual, setManual] = useState({ version: 0, atRevision: -1 });
  const lastGood = useRef<PreviewView['artifact']>(null);
  const refresh = () => setManual(({ version }) => ({ version: version + 1, atRevision: revision }));
  const render = useCallback(async ({ source }: { source: string }, { signal }: { signal: AbortSignal }) => {
    const force = source === 'manual';
    const view = await invoke('workspace.preview', { id, force }, signal);
    signal.throwIfAborted();
    // An open view keeps its own last render even if the host evicts an inactive build-cache entry.
    if (!view.error || view.artifact) lastGood.current = view.artifact;
    return JSON.stringify({ ...view, artifact: lastGood.current });
  }, [id]);
  const preview = useDebouncedHtmlPreview({ source: manual.atRevision === revision ? 'manual' : 'auto', render },
    { revision: `${revision}:${manual.version}`, delayMs: 300 });
  const view: PreviewView = preview.document ? JSON.parse(preview.document) : { artifact: null };
  return { ...view, error: preview.loading ? undefined : preview.error ?? view.error, updating: preview.loading, refresh };
}
