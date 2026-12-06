import { useEffect, useRef, useState } from 'react';
import type { AppSummary } from '../../shared/contracts';
import { livePreviewPath } from '../../shared/paths';

type DesktopPreview = {
  open: (appId: string) => Promise<void>;
  close: () => Promise<void>;
  current: () => Promise<string | undefined>;
  returnToJenzi: () => Promise<void>;
  onClosed: (callback: (appId: string) => void) => () => void;
};

declare global {
  interface Window { jenziPreview?: DesktopPreview }
}

/** The shell owns one pop-out across route changes. Electron reports closure through IPC. */
export function usePreviewWindow() {
  const [appId, setAppId] = useState<string>();
  const [error, setError] = useState('');
  const child = useRef<Window | null>(null);
  const desktop = window.jenziPreview;

  useEffect(() => {
    if (!desktop) return;
    let subscribed = true;
    const unsubscribe = desktop.onClosed((closed) => setAppId((current) => current === closed ? undefined : current));
    void desktop.current().then((current) => { if (subscribed) setAppId(current); }).catch(() => {});
    return () => { subscribed = false; unsubscribe(); };
  }, [desktop]);
  useEffect(() => {
    if (desktop || !appId) return;
    const check = () => {
      if (child.current?.closed) {
        child.current = null;
        setAppId(undefined);
      }
    };
    const timer = window.setInterval(check, 250);
    const closeWithShell = () => child.current?.close();
    window.addEventListener('focus', check);
    window.addEventListener('pagehide', closeWithShell);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('pagehide', closeWithShell);
    };
  }, [appId, desktop]);

  async function open(app: AppSummary) {
    setError('');
    try {
      if (desktop) await desktop.open(app.id);
      else {
        if (appId && appId !== app.id) {
          child.current?.close();
          child.current = null;
          setAppId(undefined);
        }
        const size = app.platform === 'expo' ? 'width=420,height=780' : 'width=1100,height=780';
        const popup = window.open(livePreviewPath(app.id), 'jenzi-live-preview', `popup,${size}`);
        if (!popup) throw new Error('Allow pop-ups for Jenzi to open the preview.');
        child.current = popup;
        popup.focus();
      }
      setAppId(app.id);
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  async function bringBack() {
    try {
      if (desktop) await desktop.close();
      else if (child.current) {
        child.current.close();
        child.current = null;
      }
      setAppId(undefined);
    } catch (failure) {
      setError((failure as Error).message);
    }
  }

  return { appId, error, open, bringBack };
}
