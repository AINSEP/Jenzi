import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { publishSettingsRefresh, subscribeToSettingsRefresh } from '@jini-ai/admin/shell/lib/settings-refresh-bus';
import { invoke, toolActionNotice } from '../../shared/api';
import type { LocalAccessSession } from '../../shared/contracts';
import { useConfirmedAction } from './confirmation.hooks';

export function useLocalAccessSettings() {
  const action = useConfirmedAction('local-access');
  const [session, setSession] = useState<LocalAccessSession>();
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState<string>();
  const [writeError, setWriteError] = useState<string>();
  const read = useRef<AbortController>(null);
  const changing = useRef(false);
  const refresh = useCallback(async () => {
    if (changing.current) return;
    read.current?.abort();
    const { signal } = read.current = new AbortController();
    try {
      const value = await invoke('settings.local_access.session', {}, signal);
      if (!signal.aborted) { setSession(value); setReadError(undefined); }
    } catch (cause) {
      if (!signal.aborted) setReadError(toolActionNotice(cause,
        'Could not load local access settings.', 'LOCAL_ACCESS_READ_FAILED'));
    }
  }, []);
  useEffect(() => {
    refresh();
    const unsubscribe = subscribeToSettingsRefresh(scope => {
      if (!scope || scope.includes('local-access')) refresh();
    });
    return () => { read.current?.abort(); unsubscribe(); };
  }, [refresh]);
  async function change() {
    if (!session || changing.current) return;
    changing.current = true;
    read.current?.abort();
    // The button is disabled while the change runs, which drops focus on the page.
    const opener = document.activeElement as HTMLElement | null;
    setBusy(true);
    setWriteError(undefined);
    try {
      setSession(session.mode === 'open' ? await invoke('settings.local_access.set', { mode: 'locked' })
        : await action.run<{ mode: 'open' }>('settings.local_access.set', { mode: 'open' }, {
          open: 'Could not request approval.', incomplete: 'Check Local access before trying again.',
        }));
    } catch (cause) {
      setWriteError(toolActionNotice(cause, 'Could not change local access.', 'LOCAL_ACCESS_WRITE_FAILED'));
    } finally {
      changing.current = false;
      // Commit now: a frame can run before React re-enables the button, and a disabled button refuses focus.
      flushSync(() => setBusy(false));
      publishSettingsRefresh(['local-access']);
      requestAnimationFrame(() => { if (document.activeElement === document.body) opener?.focus(); });
    }
  }
  return { session, busy, readError, writeError, refresh, change, action };
}

export function useChatEditSettings() {
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState<string>();
  const [writeError, setWriteError] = useState<string>();
  const read = useRef<AbortController>(null);
  const refresh = useCallback(async () => {
    if (busy) return;
    read.current?.abort();
    const { signal } = read.current = new AbortController();
    try {
      const value = await invoke('settings.chat_edits.get', {}, signal);
      if (!signal.aborted) { setEnabled(value.enabled); setReadError(undefined); }
    } catch (cause) {
      if (!signal.aborted) setReadError(toolActionNotice(cause,
        'Could not load chat permissions.', 'CHAT_PERMISSIONS_READ_FAILED'));
    }
  }, [busy]);
  useEffect(() => {
    void refresh();
    window.addEventListener('focus', refresh);
    return () => { read.current?.abort(); window.removeEventListener('focus', refresh); };
  }, [refresh]);
  async function change(next: boolean) {
    if (enabled === undefined || busy) return;
    setBusy(true);
    setWriteError(undefined);
    try {
      const result = await invoke('settings.chat_edits.set', { enabled: next, previous: enabled });
      setEnabled(result.enabled);
    } catch (cause) {
      setWriteError(toolActionNotice(cause, 'Could not change chat permissions.', 'CHAT_PERMISSIONS_WRITE_FAILED'));
    } finally { setBusy(false); }
  }
  return { enabled, busy, readError, writeError, refresh, change };
}

export function useExecutionSettingsRetry() {
  const [attempt, setAttempt] = useState(0);
  return { attempt, retry: () => setAttempt(current => current + 1) };
}
