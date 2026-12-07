import { createContext, useCallback, useContext, useEffect, useState, type FormEvent } from 'react';
import { useI18n } from '@jini-ai/ui';
import { subscribeToContentRefresh } from '@jini-ai/admin/shell/lib/content-refresh-bus';
import { invoke } from '../../shared/api';
import type { AppSummary, SecretMetadata } from '../../shared/contracts';

export const useAdminLocale = () => useI18n().locale;
export const useSecretPermissions = () => ({ canManageSiteKey: false });

/** The app tab's Secrets page names one app: show only that app's secrets and save new ones to it. */
export const SecretScope = createContext<string | undefined>(undefined);

export function useSecrets() {
  const scope = useContext(SecretScope);
  const [rows, setRows] = useState<SecretMetadata[]>([]);
  const [apps, setApps] = useState<AppSummary[]>([]);
  const [editing, setEditing] = useState<SecretMetadata>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const [next, projects] = await Promise.all([invoke('secrets.list', {}, signal), invoke('apps.list', {}, signal)]);
      if (!signal?.aborted) { setRows(next); setApps(projects); }
    } catch {
      if (!signal?.aborted) setError('Jenzi could not load the secrets.');
    }
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal);
    const unsubscribe = subscribeToContentRefresh({ listener: scope => {
      if (!scope || scope.includes('secrets')) void refresh(controller.signal);
    } });
    return () => { controller.abort(); unsubscribe(); };
  }, [refresh]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const value = String(fields.get('value') ?? '');
    // The value lives only in the password field and this one request, never React state.
    form.reset();
    const name = String(fields.get('name') ?? '');
    const appId = String(fields.get('appId') ?? '') || undefined;
    setBusy(true);
    setError('');
    try {
      await invoke('secrets.save', editing ? { id: editing.id, value } : { name, appId, value });
      setEditing(undefined);
      await refresh();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  async function remove(id: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await invoke('secrets.delete', { id });
      if (editing?.id === id) setEditing(undefined);
      await refresh();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  const shown = scope ? rows.filter(row => row.appId === scope) : rows;
  return { rows: shown, apps, scope, busy, error, editing, setEditing, save, remove };
}
