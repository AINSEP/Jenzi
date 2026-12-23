import { createContext, useCallback, useContext, useEffect, useState, type FormEvent } from 'react';
import { useI18n } from '@jini-ai/ui';
import { subscribeToContentRefresh } from '@jini-ai/admin/shell/lib/content-refresh-bus';
import { secretSaveErrors, wellKnownSecrets, type SecretField, type SecretMetadata, type WellKnownKey } from '../shared';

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

// The empty value is an unanswered choice, including while the project list
// loads. Only selecting this distinct option requests an all-project secret.
export const globalScope = 'global';

export function useSecrets() {
  const { appId: scope, port } = useContext(SecretScope)!;
  const [rows, setRows] = useState<SecretMetadata[]>([]);
  const [roster, setApps] = useState<Project[]>();
  const apps = roster ?? [];
  // A scope from the URL remains unverified until the first roster arrives.
  const resolvingScope = !!scope && roster === undefined;
  const [editing, setEditing] = useState<SecretMetadata>();
  const [removal, setRemoval] = useState<SecretMetadata>();
  const [selection, setSelection] = useState(scope ?? '');
  const [invalid, setInvalid] = useState<'appId' | 'name' | 'value'>();
  const [fieldCount, setFieldCount] = useState(0);
  const [error, setError] = useState('');
  // Which forms hold a typed value: only those show their save button as the primary action.
  const [typed, setTyped] = useState<Record<string, boolean>>({});
  const mark = (key: string, value: boolean) => setTyped(current => ({ ...current, [key]: value }));
  const noteTyped = (key: string, form: HTMLFormElement) =>
    mark(key, !!(form.elements.namedItem('value') as HTMLInputElement | null)?.value);
  const selected = apps.find(app => app.id === selection);
  const available = !scope || apps.some(app => app.id === scope);
  const hasScope = available && (selection === globalScope || !!selected);
  function clearError() {
    setError('');
    setInvalid(undefined);
  }
  function edit(row?: SecretMetadata) {
    clearError();
    setEditing(row);
    setFieldCount(0);
    mark('custom', false);
  }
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
    if (!editing && (!hasScope || fields.get('appId') !== selection)) {
      setInvalid('appId');
      setError('Choose an available app or explicitly select Jenzi for all projects.');
      return;
    }
    const value = String(fields.get('value') ?? '');
    const extra = fieldCount ? { fields: Array.from({ length: fieldCount }, (_, index) => ({
      name: String(fields.get('field-name-' + index) ?? ''), value: String(fields.get('field-value-' + index) ?? ''),
    })) } : {};
    const name = String(fields.get('name') ?? '');
    setBusy(true);
    clearError();
    try {
      await port.save(editing ? { id: editing.id, value, ...extra }
        : { name, appId: selection === globalScope ? undefined : selection, value, ...extra });
      // Keep rejected drafts in their mounted inputs only. Reset after the
      // server accepts the exact scope, never before awaiting its decision.
      form.reset();
      mark('custom', false);
      if (!editing && selection === globalScope) setSelection(scope ?? '');
      edit();
      await refresh();
    } catch (failure) {
      const message = (failure as Error).message;
      if (message === secretSaveErrors.appId) {
        setInvalid('appId');
        await refresh();
      } else if (message === secretSaveErrors.name || message === secretSaveErrors.duplicate) setInvalid('name');
      else if (message === secretSaveErrors.value) setInvalid('value');
      setError(message);
    }
    finally { setBusy(false); }
  }
  async function remove() {
    if (busy || !removal) return;
    const { id } = removal;
    setRemoval(undefined);
    setBusy(true);
    clearError();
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
    if (busy || !available) return;
    const form = event.currentTarget;
    const value = String(new FormData(form).get('value') ?? '');
    const entry = wellKnownSecrets.find(item => item.key === key)!;
    const saved = rows.find(row => row.name === entry.name && row.appId === scope);
    setBusy(true);
    clearError();
    try {
      await port.save(saved ? { id: saved.id, value } : { name: entry.name, appId: scope, value });
      form.reset();
      mark(key, false);
      await refresh();
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  const tokens = wellKnownSecrets.map(entry => ({ ...entry, saved: rows.some(row => row.name === entry.name && row.appId === scope) }));
  const shown = scope ? rows.filter(row => row.appId === scope) : rows;
  return { rows: shown, tokens, apps, scope, busy, error, editing, setEditing: edit, fieldCount, setFieldCount, save, saveWellKnown,
    selection, selected, resolvingScope, available, hasScope, invalid, choose: (next: string) => { clearError(); setSelection(next); },
    removal, setRemoval, remove, typed, noteTyped };
}
