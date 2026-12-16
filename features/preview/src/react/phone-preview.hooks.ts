import { useEffect, useRef, useState } from 'react';
import type { PhoneRuntimeUpdate } from '../contract.ts';
import type { PreviewHost } from './host.ts';

type PhonePreview = { state: 'idle' | 'starting' } | { state: 'ready'; sessionId: string; url: string;
  revision: string; restartRequired?: boolean; devices?: PhoneRuntimeUpdate['devices']; previous?: string; notice?: string }
  | { state: 'stopped' | 'error'; message: string; lastGood?: string };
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
export function usePhonePreview(id: string, startPhone: PreviewHost['startPhone'], autoStart = false, surface = 'preview', assistantSession?: number) {
  const stopKey = surface + ':' + id;
  const [preview, setPreview] = useState<PhonePreview>({ state: 'idle' });
  const current = useRef<AbortController | null>(null);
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

  async function open(lastGood?: string, session?: number) {
    if (current.current) return;
    ownerStopped.delete(stopKey);
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setPreview({ state: 'starting' });
    let started = false;
    try {
      // StrictMode replays mount effects synchronously. Let cleanup cancel the first
      // controller before a request can start Metro or attach to an approved share.
      await Promise.resolve();
      if (signal.aborted) return;
      const body = await startPhone(id, signal, lastGood, session);
      const reader = body.pipeThrough(new TextDecoderStream()).getReader();
      try {
        let pending = '';
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          if (signal.aborted) continue;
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
            if (share) attached.current = share;
            setPreview({ state: 'ready', sessionId, url, revision, previous: lastGood, notice });
          }
        }
      } finally { reader.releaseLock(); }
      if (!signal.aborted) setPreview({ state: 'stopped', message: stopped });
    } catch (error) {
      if (!signal.aborted) setPreview(started ? { state: 'stopped', message: stopped }
        : { state: 'error', message: (error as Error).message || 'Could not start the phone preview.',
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
    current.current?.abort();
    current.current = null;
    setPreview({ state: 'idle' });
  }
  function restart() { close(); void open(); }
  return { preview, open, close, restart, link: phoneLink(preview.state) };
}

/** The phone link status in plain words: only a ready link can be scanned. */
function phoneLink(state: PhonePreview['state']) {
  return state === 'ready' ? 'ready to scan' : state === 'starting' ? 'starting' : 'off';
}
