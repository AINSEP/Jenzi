import { useEffect, useRef, useState } from 'react';
import { phonePreviewOperation, showPhonePreviewEvent } from '../../shared/contracts';

export function usePhonePreviewPrompt(id: string, visible: boolean, showPreview: () => void) {
  const [prompted, setPrompted] = useState(false);
  useEffect(() => {
    const show = (event: Event) => {
      if ((event as CustomEvent<unknown>).detail !== id) return;
      setPrompted(true);
      showPreview();
    };
    window.addEventListener(showPhonePreviewEvent, show);
    return () => window.removeEventListener(showPhonePreviewEvent, show);
  }, [id, showPreview]);
  useEffect(() => { if (!visible) setPrompted(false); }, [visible]);
  return prompted;
}

type PhonePreview = { state: 'idle' | 'starting' } | { state: 'ready'; url: string } | { state: 'stopped' | 'error'; message: string };
const stopped = 'Phone preview stopped. Open a new QR code to reconnect.';

export function usePhonePreview(id: string) {
  const [preview, setPreview] = useState<PhonePreview>({ state: 'idle' });
  const current = useRef<AbortController | null>(null);

  useEffect(() => {
    const disconnect = () => {
      current.current?.abort();
      current.current = null;
    };
    const pageHide = () => { disconnect(); setPreview({ state: 'idle' }); };
    window.addEventListener('pagehide', pageHide);
    return () => { window.removeEventListener('pagehide', pageHide); disconnect(); };
  }, [id]);

  async function open() {
    if (current.current) return;
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setPreview({ state: 'starting' });
    let started = false;
    try {
      const reply = await fetch('/api/tools/call', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: phonePreviewOperation, input: { id } }), signal,
      });
      if (!reply.ok) throw new Error((await reply.json()).error);
      const reader = reply.body!.pipeThrough(new TextDecoderStream()).getReader();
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

  function close() {
    current.current?.abort();
    current.current = null;
    setPreview({ state: 'idle' });
  }
  return { preview, open, close };
}
