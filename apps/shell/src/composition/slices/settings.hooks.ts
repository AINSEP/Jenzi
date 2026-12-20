import { useEffect, useRef, useState } from 'react';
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
  useEffect(() => {
    function refresh() {
      if (changing.current) return;
      read.current?.abort();
      read.current = new AbortController();
      const { signal } = read.current;
      void invoke('settings.local_access.session', {}, signal).then(value => {
        if (!signal.aborted) { setSession(value); setReadError(undefined); }
      }).catch(cause => {
        if (!signal.aborted) setReadError(toolActionNotice(cause,
          'Could not load local access settings.', 'LOCAL_ACCESS_READ_FAILED'));
      });
    }
    refresh();
    const unsubscribe = subscribeToSettingsRefresh(scope => {
      if (!scope || scope.includes('local-access')) refresh();
    });
    return () => { read.current?.abort(); unsubscribe(); };
  }, []);
  async function change() {
    if (!session || changing.current) return;
    changing.current = true;
    read.current?.abort();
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
      setBusy(false);
      publishSettingsRefresh(['local-access']);
    }
  }
  return { session, busy, error: writeError ?? readError, change, action };
}

export function useChatEditSettings() {
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [readError, setReadError] = useState<string>();
  const [writeError, setWriteError] = useState<string>();
  useEffect(() => {
    if (busy) return;
    let current: AbortController;
    function refresh() {
      current?.abort();
      current = new AbortController();
      const { signal } = current;
      void invoke('settings.chat_edits.get', {}, signal).then(value => {
        if (!signal.aborted) { setEnabled(value.enabled); setReadError(undefined); }
      }).catch(cause => {
        if (!signal.aborted) setReadError(toolActionNotice(cause,
          'Could not load chat permissions.', 'CHAT_PERMISSIONS_READ_FAILED'));
      });
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => { current.abort(); window.removeEventListener('focus', refresh); };
  }, [busy]);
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
  return { enabled, busy, error: writeError ?? readError, change };
}
