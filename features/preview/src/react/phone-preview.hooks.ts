import { useEffect, useRef, useState } from 'react';
import type { PhoneRuntimeUpdate } from '../contract.ts';
import type { PreviewHost } from './host.ts';

type BusyPhone = { id: string; sessionId: string; name: string };
type PhonePreview = { state: 'idle' | 'starting' } | { state: 'ready'; sessionId: string; url: string;
  revision: string; restartRequired?: boolean; devices?: PhoneRuntimeUpdate['devices']; previous?: string; notice?: string; restartError?: string }
  | { state: 'stopped' | 'error'; message: string; lastGood?: string; busyPhone?: BusyPhone };
const stopped = 'Phone preview stopped. Open a new QR code to reconnect.';
/**
 * Apps whose phone preview the owner stopped, per surface, for the life of the page. The panel remounts when the
 * owner leaves Preview and comes back (or a parent re-renders it), so Stop cannot live in the panel's own state.
 */
const ownerStopped = new Set<string>();

/**
 * Runs one phone preview stream. With `autoStart`, the preview starts once on its own as soon as it is allowed
 * (owner 12-10: an Expo app's phone panel shows the QR without a click). After Stop it stays off until asked again,
 * even when the panel remounts. `surface` scopes that Stop: the Expo page is its own, deliberate request.
 */
export function usePhonePreview(id: string, host: PreviewHost, autoStart = false, surface = 'preview', assistantSession?: number) {
  const stopKey = surface + ':' + id;
  const [preview, setPreview] = useState<PhonePreview>({ state: 'idle' });
  const current = useRef<AbortController | null>(null);
  const readySession = useRef<string | undefined>(undefined);
  const stopping = useRef<Promise<unknown> | undefined>(undefined);
  const autoStarted = useRef(false);
  const attached = useRef<number | undefined>(undefined);

  useEffect(() => {
    const disconnect = () => {
      current.current?.abort();
      current.current = null;
    };
    const pageHide = () => { disconnect(); setPreview({ state: 'idle' }); };
    window.addEventListener('pagehide', pageHide);
    return () => {
      window.removeEventListener('pagehide', pageHide);
      // A start cut off by an unmount (or React's dev double-run of effects) was not the owner's Stop: let it auto-start again.
      if (current.current) { autoStarted.current = false; attached.current = undefined; setPreview({ state: 'idle' }); }
      disconnect();
    };
  }, [id]);

  async function open(lastGood?: string, session?: number, clearSession?: string, stopOther?: BusyPhone) {
    const prior = current.current;
    if (clearSession ? !prior || readySession.current !== clearSession : prior) return;
    readySession.current = undefined;
    ownerStopped.delete(stopKey);
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    // Keep the old stream alive for the server's identity check. Stop or unmount cancels both.
    const cancelPrior = () => prior?.abort();
    if (prior) signal.addEventListener('abort', cancelPrior, { once: true });
    setPreview({ state: 'starting' });
    let started = false;
    try {
      // StrictMode replays mount effects synchronously. Let cleanup cancel the first
      // controller before a request can start Metro or attach to an approved share.
      await stopping.current;
      if (signal.aborted) return;
      if (stopOther) await host.stopPhone(stopOther.id, stopOther.sessionId, signal);
      if (signal.aborted) return;
      const body = await host.startPhone(id, signal, lastGood, session, clearSession);
      cancelPrior();
      signal.removeEventListener('abort', cancelPrior);
      const reader = body.pipeThrough(new TextDecoderStream()).getReader();
      try {
        let pending = '';
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          if (signal.aborted || current.current !== controller) continue;
          pending += chunk.value;
          const lines = pending.split('\n');
          pending = lines.pop()!;
          for (const line of lines) {
            if (!line) continue;
            const frame = JSON.parse(line);
            if (started) {
              // Late events from a previous share cannot replace the current QR or its devices.
              setPreview(value => {
                if (value.state !== 'ready' || value.sessionId !== frame.sessionId) return value;
                if (frame.type === 'devices') return { ...value, devices: frame.devices };
                if (frame.type === 'revision') return { ...value, revision: frame.revision, restartRequired: frame.restartRequired };
                return value;
              });
              continue;
            }
            const { url, revision, notice, session: share, sessionId } = frame;
            started = true;
            readySession.current = sessionId;
            if (share) attached.current = share;
            setPreview({ state: 'ready', sessionId, url, revision, previous: lastGood, notice });
          }
        }
      } finally { reader.releaseLock(); }
      if (!signal.aborted && current.current === controller) setPreview({ state: 'stopped', message: stopped });
    } catch (error) {
      if (signal.aborted || current.current !== controller) return;
      if (prior && !prior.signal.aborted && preview.state === 'ready') {
        signal.removeEventListener('abort', cancelPrior);
        current.current = prior;
        readySession.current = preview.sessionId;
        setPreview({ ...preview, restartError: 'Could not restart the phone preview. Try again.' });
        return;
      }
      setPreview(started ? { state: 'stopped', message: stopped }
        : { state: 'error', message: (error as Error).message || 'Could not start the phone preview.',
          busyPhone: (error as { busyPhone?: BusyPhone }).busyPhone,
          lastGood: error instanceof Error && 'lastGoodPhone' in error && typeof error.lastGoodPhone === 'string'
            ? error.lastGoodPhone : undefined });
    } finally {
      if (current.current === controller) current.current = null;
      controller.abort();
    }
  }

  useEffect(() => {
    // A new owner-approved share can arrive while this panel is already open.
    // Attach only to that session, never start another one from a stale event.
    if (assistantSession !== undefined) {
      if (!current.current && attached.current !== assistantSession) {
        attached.current = assistantSession;
        autoStarted.current = true;
        void open(undefined, assistantSession);
      }
      return;
    }
    if (!autoStart || autoStarted.current || ownerStopped.has(stopKey)) return;
    autoStarted.current = true;
    void open();
  }, [autoStart, stopKey, assistantSession, preview.state]);

  function close() {
    ownerStopped.add(stopKey);
    const sessionId = readySession.current;
    readySession.current = undefined;
    // A deliberate Stop revokes this session immediately. Closing the stream is
    // still the fallback if the shell became unreachable during the click.
    if (sessionId && current.current) {
      stopping.current = host.stopPhone(id, sessionId, AbortSignal.timeout(7000)).catch(() => {});
    }
    current.current?.abort();
    current.current = null;
    setPreview({ state: 'idle' });
  }
  function restart() { close(); void open(); }
  function clearCache() {
    if (preview.state === 'ready' && preview.sessionId) void open(undefined, undefined, preview.sessionId);
  }
  return { preview, open, close, restart, clearCache, link: phoneLink(preview.state) };
}

/** The phone link status in plain words: only a ready link can be scanned. */
function phoneLink(state: PhonePreview['state']) {
  return state === 'ready' ? 'ready to scan' : state === 'starting' ? 'starting' : 'off';
}
