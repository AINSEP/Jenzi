import { useEffect, useState } from 'react';
import type { ExpoDownloadStatus } from '../contract.ts';
import type { PreviewHost } from './host.ts';

const checkEveryMs = 3000;

/** A refused request keeps its code beside its reason. */
const refusal = ({ message, code }: Error & { code?: string }) =>
  code && !message.includes(code) ? `${message} [${code}]` : message;

/** `auto` starts a missing download when shown. Leaving only stops the checking; the download carries on. */
export function useExpoDownload({ id, host, auto }: { id: string; host: PreviewHost; auto: boolean }) {
  const [status, setStatus] = useState<ExpoDownloadStatus>();
  const [error, setError] = useState('');
  const [round, setRound] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    // Only the first check may start anything, and `start` leaves a failed download alone.
    const check = (action: 'start' | 'status') => void host.expoDownload(id, action, signal).then(next => {
      if (signal.aborted) return;
      setStatus(next);
      setError('');
      if (next.state === 'downloading') timer = window.setTimeout(() => check('status'), checkEveryMs);
    }, (failure: Error) => { if (!signal.aborted) setError(refusal(failure)); });
    check(auto ? 'start' : 'status');
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [id, host, auto, round]);
  /** The owner's click: the first download on request, or another try after a failure. */
  const download = () => {
    setError('');
    void host.expoDownload(id, 'retry', new AbortController().signal).then(next => {
      setStatus(next);
      setRound(value => value + 1);
    }, (failure: Error) => setError(refusal(failure)));
  };
  return { status, error, download };
}

/** What a starting phone preview is downloading for this app. Empty when nothing is, or when the question fails. */
export function useExpoPackages({ id, host, starting }: { id: string; host: PreviewHost; starting: boolean }) {
  const [packages, setPackages] = useState<readonly string[]>([]);
  useEffect(() => {
    if (!starting) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    const check = () => void host.expoDownload(id, 'packages', signal).then(next => next.packages ?? [], () => []).then(next => {
      if (signal.aborted) return;
      setPackages(next);
      timer = window.setTimeout(check, checkEveryMs);
    });
    // Most starts fetch nothing and need no question: the first one waits a moment.
    timer = window.setTimeout(check, 1000);
    return () => { controller.abort(); window.clearTimeout(timer); setPackages([]); };
  }, [id, host, starting]);
  return packages;
}
