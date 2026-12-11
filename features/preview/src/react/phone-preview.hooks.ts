import { useEffect, useRef, useState } from 'react';
import type { PreviewHost } from './host.ts';

type PhonePreview = { state: 'idle' | 'starting' } | { state: 'ready'; url: string } | { state: 'stopped' | 'error'; message: string };
const stopped = 'Phone preview stopped. Open a new QR code to reconnect.';

/**
 * Runs one phone preview stream. With `autoStart`, the preview starts once on its own as soon as it is allowed
 * (owner 12-10: an Expo app's phone panel shows the QR without a click). After Stop it stays off until asked again.
 */
export function usePhonePreview(id: string, startPhone: PreviewHost['startPhone'], autoStart = false) {
  const [preview, setPreview] = useState<PhonePreview>({ state: 'idle' });
  const current = useRef<AbortController | null>(null);
  const autoStarted = useRef(false);
  const diagPrev = useRef<unknown[]>([]); // DIAG
  const diagNow = [id, startPhone, autoStart]; // DIAG
  if (diagNow.some((value, index) => value !== diagPrev.current[index])) console.debug('[phone-diag] changed', ['id', 'startPhone', 'autoStart'].filter((_, index) => diagNow[index] !== diagPrev.current[index]).join(','), String(autoStart)); // DIAG
  diagPrev.current = diagNow; // DIAG

  useEffect(() => {
    const disconnect = () => {
      current.current?.abort();
      current.current = null;
    };
    const pageHide = () => { disconnect(); setPreview({ state: 'idle' }); };
    window.addEventListener('pagehide', pageHide);
    console.debug('[phone-diag] id effect', id); // DIAG
    return () => { console.debug('[phone-diag] id cleanup', id, new Error().stack); window.removeEventListener('pagehide', pageHide); disconnect(); }; // DIAG
  }, [id]);

  async function open() {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setPreview({ state: 'starting' });
    let started = false;
    try {
      const body = await startPhone(id, signal);
      const reader = body.pipeThrough(new TextDecoderStream()).getReader();
      try {
        let pending = '';
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
          if (started || signal.aborted) continue;
          pending += chunk.value;
          const newline = pending.indexOf('\n');
          if (newline < 0) continue;
          const { url } = JSON.parse(pending.slice(0, newline)) as { url: string };
          started = true;
          if (!signal.aborted) setPreview({ state: 'ready', url });
        }
      } finally { reader.releaseLock(); }
      if (!signal.aborted) setPreview({ state: 'stopped', message: stopped });
    } catch (error) {
      if (!signal.aborted) setPreview(started ? { state: 'stopped', message: stopped }
        : { state: 'error', message: (error as Error).message || 'Could not start the phone preview.' });
    } finally {
      if (current.current === controller) current.current = null;
      controller.abort();
    }
  }

  useEffect(() => {
    console.debug('[phone-diag] autoStart effect', String(autoStart), String(autoStarted.current)); // DIAG
    if (!autoStart || autoStarted.current) return;
    autoStarted.current = true;
    void open();
  }, [autoStart]);

  function close() {
    current.current?.abort();
    current.current = null;
    setPreview({ state: 'idle' });
  }
  return { preview, open, close, link: phoneLink(preview.state) };
}

/** The phone link status in plain words: only a ready link can be scanned. */
function phoneLink(state: PhonePreview['state']) {
  return state === 'ready' ? 'ready to scan' : state === 'starting' ? 'starting' : 'off';
}
