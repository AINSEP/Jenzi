import { useEffect, useState } from 'react';
import { subscribeToSettingsRefresh } from '@jini-ai/admin/shell/lib/settings-refresh-bus';
import { invoke } from '../../shared/api';
import type { LocalAccessSession } from '../../shared/contracts';
import { useConfirmedAction } from './confirmation.hooks';

export function useLocalAccessSettings() {
  const action = useConfirmedAction('local-access');
  const [session, setSession] = useState<LocalAccessSession>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    let current: AbortController;
    function refresh() {
      current?.abort();
      current = new AbortController();
      const { signal } = current;
      void invoke('settings.local_access.session', {}, signal).then(value => {
        if (!signal.aborted) { setSession(value); setError(undefined); }
      }).catch(() => {
        if (!signal.aborted) setError('Open Settings in a signed-in Jenzi tab or the desktop app to manage local access.');
      });
    }
    refresh();
    const unsubscribe = subscribeToSettingsRefresh(scope => {
      if (!scope || scope.includes('local-access')) refresh();
    });
    return () => { current.abort(); unsubscribe(); };
  }, []);
  async function change() {
    if (!session || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      setSession(session.mode === 'open' ? await invoke('settings.local_access.set', { mode: 'locked' })
        : await action.run<{ mode: 'open' }>('settings.local_access.set', { mode: 'open' }, {
          open: 'Could not request approval.', incomplete: 'Check Local access before trying again.',
        }));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change local access.');
    } finally { setBusy(false); }
  }
  return { session, busy, error, change, action };
}

export function useChatEditSettings() {
  const [enabled, setEnabled] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  useEffect(() => {
    if (busy) return;
    let current: AbortController;
    function refresh() {
      current?.abort();
      current = new AbortController();
      const { signal } = current;
      void invoke('settings.chat_edits.get', {}, signal).then(value => {
        if (!signal.aborted) setEnabled(value.enabled);
      }).catch(() => {
        if (!signal.aborted) setError('Open Settings in a signed-in Jenzi tab or the desktop app to manage chat permissions.');
      });
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => { current.abort(); window.removeEventListener('focus', refresh); };
  }, [busy]);
  async function change(next: boolean) {
    if (enabled === undefined || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const result = await invoke('settings.chat_edits.set', { enabled: next, previous: enabled });
      setEnabled(result.enabled);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not change chat permissions.');
    } finally { setBusy(false); }
  }
  return { enabled, busy, error, change };
}
