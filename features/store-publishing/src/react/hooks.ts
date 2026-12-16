import { useEffect, useRef, useState } from 'react';
import type { StoreView } from '../index.ts';

export function useStore(request: (input: Record<string, string>) => Promise<StoreView>) {
  const [view, setView] = useState<StoreView>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const sequence = useRef(0);
  async function send(action: string, fields: Record<string, string> = {}) {
    const current = ++sequence.current;
    setBusy(true);
    setError(false);
    try {
      const result = await request({ action, ...fields, ...(view && { challenge: view.challenge }) });
      if (current === sequence.current) setView(result);
    } catch {
      if (current === sequence.current) setError(true);
    } finally { if (current === sequence.current) setBusy(false); }
  }
  // Both app and plugin identity are React keys. Never replay a mutation on render.
  useEffect(() => { void send('status'); return () => { sequence.current++; }; }, []);
  return { view, busy, error, send };
}

/** The key field is a React key for the selected store, so it is never replayed on render. */
export function useStoreKey() {
  return useRef<HTMLInputElement>(null);
}
