import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useI18n } from '@jini-ai/ui';
import { subscribeToContentRefresh } from '@jini-ai/admin/shell/lib/content-refresh-bus';
import { reconnectsOnSave } from './reconnect';
import { secretSaveErrors, wellKnownSecrets, type SecretField, type SecretMetadata, type WellKnownKey } from '../shared';

type Project = { id: string; name: string };
type TokenScope = 'app' | 'all';
export interface SecretsPort {
  listProjects(signal?: AbortSignal): Promise<Project[]>;
  list(signal?: AbortSignal): Promise<SecretMetadata[]>;
  save(input: { id?: string; appId?: string; name?: string; value: string; fields?: SecretField[] }
    | { id: string; useForAllApps: true; replaceId?: string }): Promise<unknown>;
  remove(id: string): Promise<unknown>;
}

export const useAdminLocale = () => useI18n().locale;
export const useSecretPermissions = () => ({ canManageSiteKey: false });

/** The app tab's Secrets page names one app: show what that app can use, and save for all apps unless told otherwise. */
export const SecretScope = createContext<{ appId?: string; port: SecretsPort } | undefined>(undefined);

const chooseAgain = 'Choose an available app or explicitly select Jenzi for all projects.';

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
  const [selection, setSelection] = useState(scope ? globalScope : '');
  const [tokenScopes, setTokenScopes] = useState<Partial<Record<WellKnownKey, TokenScope>>>({});
  const [replacing, setReplacing] = useState<{ row: SecretMetadata; replaceId: string; reconnect: boolean }>();
  const [shareError, setShareError] = useState('');
  const [newName, setNewName] = useState('');
  const [invalid, setInvalid] = useState<'appId' | 'name' | 'value'>();
  const [addCount, setAddCount] = useState(0);
  const [replaceCount, setReplaceCount] = useState(0);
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
    setShareError('');
    setInvalid(undefined);
  }
  function edit(row?: SecretMetadata) {
    clearError();
    setEditing(row);
    setReplaceCount(0);
    mark('replace', false);
  }
  // Cancel removes itself, so focus goes back to the row's Replace button that opened the form.
  const opener = useRef<HTMLElement | null>(null);
  function replace(row: SecretMetadata) {
    opener.current = document.activeElement as HTMLElement | null;
    edit(row);
  }
  function cancelReplace() {
    edit();
  }
  function escapeReplace(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !editing || busy) return;
    event.preventDefault();
    cancelReplace();
  }
  const [readError, setReadError] = useState('');
  const reading = useRef<AbortController | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const focusValue = useCallback((input: HTMLInputElement | null) => input?.focus(), []);
  useLayoutEffect(() => {
    // Saving disables the row until the refreshed list arrives.
    if (editing || busy) return;
    if (document.activeElement === document.body) opener.current?.focus();
    opener.current = null;
  }, [editing, busy]);
  const refresh = useCallback(async () => {
    reading.current?.abort();
    const { signal } = reading.current = new AbortController();
    try {
      const [next, projects] = await Promise.all([port.list(signal), port.listProjects(signal)]);
      if (!signal.aborted) { setRows(next); setApps(projects); setReadError(''); }
    } catch {
      if (!signal.aborted) setReadError('Jenzi could not load the secrets.');
    }
  }, [port]);
  useEffect(() => {
    void refresh();
    const unsubscribe = subscribeToContentRefresh({ listener: scope => {
      if (!scope || scope.includes('secrets')) void refresh();
    } });
    return () => { reading.current?.abort(); unsubscribe(); };
  }, [refresh]);

  function customInput(fields: FormData) {
    const value = String(fields.get('value') ?? '');
    const fieldCount = editing ? replaceCount : addCount;
    const extra = fieldCount ? { fields: Array.from({ length: fieldCount }, (_, index) => ({
      name: String(fields.get('field-name-' + index) ?? ''), value: String(fields.get('field-value-' + index) ?? ''),
    })) } : {};
    const name = String(fields.get('name') ?? '');
    return editing ? { id: editing.id, value, ...extra }
      : { name, appId: selection === globalScope ? undefined : selection, value, ...extra };
  }
  async function showSaveError(message: string) {
    if (message === secretSaveErrors.appId) {
      setInvalid('appId');
      setError(chooseAgain);
      await refresh();
      return;
    }
    if (message === secretSaveErrors.name || message === secretSaveErrors.duplicate) setInvalid('name');
    else if (message === secretSaveErrors.value) setInvalid('value');
    setError(message);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    if (!editing && (!hasScope || fields.get('appId') !== selection)) {
      setInvalid('appId');
      setError(chooseAgain);
      return;
    }
    setBusy(true);
    clearError();
    try {
      await port.save(customInput(fields));
      // Keep rejected drafts in their mounted inputs only. Reset after the
      // server accepts the exact scope, never before awaiting its decision.
      form.reset();
      if (!editing) {
        mark('custom', false);
        setNewName('');
        setAddCount(0);
        setSelection(scope ? globalScope : selection === globalScope ? '' : selection);
      }
      edit();
      await refresh();
    } catch (failure) {
      await showSaveError((failure as Error).message);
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
  async function share(row: SecretMetadata, replaceId?: string) {
    if (busy) return;
    setReplacing(undefined);
    setBusy(true);
    clearError();
    try {
      await port.save({ id: row.id, useForAllApps: true, ...(replaceId ? { replaceId } : {}) });
      await refresh();
    } catch (error) {
      setShareError((error as Error).message);
      // The list is out of date when this fails: reload it so the next try asks about the right token.
      await refresh();
    }
    finally { setBusy(false); }
  }
  /** Ask first when an all-apps token of this name exists; it is never overwritten silently. */
  function useForAllApps(row: SecretMetadata) {
    const prior = rows.find(other => !other.appId && other.name === row.name);
    if (prior) setReplacing({ row, replaceId: prior.id, reconnect: !!prior.cloudflare });
    else void share(row);
  }
  // A custom secret can be a token Jenzi reads, typed by name.
  const newReconnects = !!selection && reconnectsOnSave(rows, { name: newName, appId: selection === globalScope ? undefined : selection });
  const tokens = wellKnownSecrets.map(entry => {
    const own = !!scope && rows.some(row => row.name === entry.name && row.appId === scope);
    const wide = rows.some(row => row.name === entry.name && !row.appId);
    const target: TokenScope = scope && (tokenScopes[entry.key] ?? (own ? 'app' : 'all')) === 'app' ? 'app' : 'all';
    const reconnect = reconnectsOnSave(rows, { name: entry.name, appId: target === 'app' ? scope : undefined });
    return { ...entry, own, wide, target, reconnect, saved: target === 'app' ? own : wide };
  });
  /** Saving or replacing a well-known token: fixed name, the scope shown beside the button. The value is read from the form and never kept. */
  async function saveWellKnown(key: WellKnownKey, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !available) return;
    const form = event.currentTarget;
    const value = String(new FormData(form).get('value') ?? '');
    const entry = tokens.find(item => item.key === key)!;
    const appId = entry.target === 'app' ? scope : undefined;
    const saved = rows.find(row => row.name === entry.name && row.appId === appId);
    setBusy(true);
    clearError();
    try {
      await port.save(saved ? { id: saved.id, value } : { name: entry.name, appId, value });
      form.reset();
      mark(key, false);
      await refresh();
      setTokenScopes(current => ({ ...current, [key]: undefined }));
    } catch (error) {
      const message = (error as Error).message;
      if (message !== secretSaveErrors.appId) { setError(message); return; }
      // The app is gone: never save this anywhere else by itself.
      setError(chooseAgain);
      await refresh();
    }
    finally { setBusy(false); }
  }
  function beginTokenDraft(key: WellKnownKey, target: TokenScope) {
    if (!scope) return;
    // A refresh may change the default while the draft still belongs to the original scope.
    setTokenScopes(current => current[key] === undefined ? { ...current, [key]: target } : current);
  }
  const chooseTokenScope = (key: WellKnownKey, next: TokenScope) => setTokenScopes(current => ({ ...current, [key]: next }));
  const shown = scope ? rows.filter(row => !row.appId || row.appId === scope) : rows;
  return { rows: shown, read: roster !== undefined, tokens, apps, scope, busy, error, readError, refresh, editing, focusValue, replace, cancelReplace, escapeReplace,
    addCount, setAddCount, replaceCount, setReplaceCount, save, saveWellKnown,
    selection, selected, resolvingScope, available, hasScope, invalid, choose: (next: string) => { clearError(); setSelection(next); },
    removal, setRemoval, remove, typed, noteTyped, setNewName, newReconnects, beginTokenDraft, chooseTokenScope, useForAllApps, share, shareError, replacing, setReplacing };
}
