import { createContext, useCallback, useContext, useEffect, useState, type FormEvent } from 'react';
import { useI18n } from '@jini-ai/ui';
import { subscribeToContentRefresh } from '@jini-ai/admin/shell/lib/content-refresh-bus';
import { wellKnownSecrets, type SecretField, type SecretMetadata, type WellKnownKey } from '../shared';

type Project = { id: string; name: string };
export interface SecretsPort {
  listProjects(signal?: AbortSignal): Promise<Project[]>;
  list(signal?: AbortSignal): Promise<SecretMetadata[]>;
  save(input: { id?: string; appId?: string; name?: string; value: string; fields?: SecretField[] }): Promise<unknown>;
  remove(id: string): Promise<unknown>;
}

export const useAdminLocale = () => useI18n().locale;
export const useSecretPermissions = () => ({ canManageSiteKey: false });

/** The app tab's Secrets page names one app: show only that app's secrets and save new ones to it. */
export const SecretScope = createContext<{ appId?: string; port: SecretsPort } | undefined>(undefined);

export function useSecrets() {
  const { appId: scope, port } = useContext(SecretScope)!;
  const [rows, setRows] = useState<SecretMetadata[]>([]);
  const [apps, setApps] = useState<Project[]>([]);
  const [editing, setEditing] = useState<SecretMetadata>();
  const [fieldCount, setFieldCount] = useState(0);
  function edit(row?: SecretMetadata) {
    setEditing(row);
    setFieldCount(0);
  }
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const [next, projects] = await Promise.all([port.list(signal), port.listProjects(signal)]);
      if (!signal?.aborted) { setRows(next); setApps(projects); }
    } catch {
      if (!signal?.aborted) setError('Jenzi could not load the secrets.');
    }
  }, [port]);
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
    const extra = fieldCount ? { fields: Array.from({ length: fieldCount }, (_, index) => ({
      name: String(fields.get('field-name-' + index) ?? ''), value: String(fields.get('field-value-' + index) ?? ''),
    })) } : {};
    // The value lives only in the password field and this one request, never React state.
    form.reset();
    const name = String(fields.get('name') ?? '');
    const appId = String(fields.get('appId') ?? '') || undefined;
    setBusy(true);
    setError('');
    try {
      await port.save(editing ? { id: editing.id, value, ...extra } : { name, appId, value, ...extra });
      edit();
      await refresh();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  async function remove(id: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await port.remove(id);
      if (editing?.id === id) edit();
      await refresh();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  /** Saving or replacing a well-known token: fixed name, explicitly selected scope. The value is read from the form and never kept. */
  async function saveWellKnown(key: WellKnownKey, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const value = String(new FormData(form).get('value') ?? '');
    form.reset();
    const entry = wellKnownSecrets.find(item => item.key === key)!;
    const saved = rows.find(row => row.name === entry.name && row.appId === scope);
    setBusy(true);
    setError('');
    try {
      await port.save(saved ? { id: saved.id, value } : { name: entry.name, appId: scope, value });
      await refresh();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  const tokens = wellKnownSecrets.map(entry => ({ ...entry, saved: rows.some(row => row.name === entry.name && row.appId === scope) }));
  const shown = scope ? rows.filter(row => row.appId === scope) : rows;
  return { rows: shown, tokens, apps, scope, busy, error, editing, setEditing: edit, fieldCount, setFieldCount, save, saveWellKnown, remove };
}
