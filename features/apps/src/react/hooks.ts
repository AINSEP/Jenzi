import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { appDisplayName, type AppPlatform, type AppSummary } from '../contract';

export interface AppsPort {
  list(signal?: AbortSignal): Promise<AppSummary[]>;
  create(name: string, platform: AppPlatform): Promise<AppSummary>;
  rename(id: string, name: string): Promise<AppSummary>;
  remove(id: string): Promise<unknown>;
}

/** The New app button returns focus after Cancel, and the name field opens ready to type. */
export function useAppsPageControls(renamingId?: string) {
  const createButton = useRef<HTMLButtonElement>(null);
  const prepareNameField = useCallback((input: HTMLInputElement | null) => {
    if (!input) return;
    input.maxLength = 80;
    input.focus();
  }, []);
  // Escape and Cancel close the editor and put focus back on the control that opened it.
  const previousRename = useRef<string | undefined>(undefined);
  useLayoutEffect(() => {
    const id = previousRename.current;
    previousRename.current = renamingId;
    if (id && !renamingId && document.activeElement === document.body) {
      document.querySelector<HTMLButtonElement>(`[data-rename="${CSS.escape(id)}"] button`)?.focus();
    }
  }, [renamingId]);
  const closeForm = useCallback((close: () => void) => {
    close();
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) createButton.current?.focus();
    });
  }, []);
  return { createButton, prepareNameField, closeForm };
}

export function useApps({ port, openApp, route }: { port: AppsPort; openApp: (app: AppSummary) => void; route: string }) {
  const [refreshCount, setRefreshCount] = useState(0);
  const refresh = useCallback(() => setRefreshCount((count) => count + 1), []);
  const [apps, setApps] = useState<AppSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState<string>();
  const [removal, setRemoval] = useState<AppSummary>();
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  const [savingName, setSavingName] = useState(false);
  const [creating, setCreating] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [platform, setPlatform] = useState<AppPlatform>('react');
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void port.list(controller.signal).then((list) => { setApps(list); setLoadError(''); }).catch((failure: Error) => {
      if (!controller.signal.aborted) setLoadError(failure.message);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [port, route, refreshCount]);

  async function create() {
    if (!name.trim() || creating) return;
    setCreating(true);
    setError('');
    try {
      const app = await port.create(name, platform);
      setApps((current) => [app, ...current]);
      setName('');
      setPlatform('react');
      setShowForm(false);
      openApp(app);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setCreating(false);
    }
  }
  const rename = useCallback(async (id: string, name: string) => {
    const renamed = await port.rename(id, name);
    setApps((current) => current.map((app) => app.id === id ? renamed : app));
    refresh();
  }, [port, refresh]);

  function editName(app?: AppSummary) {
    setError('');
    setRenaming(app && { id: app.id, name: app.name });
  }
  async function saveName() {
    if (!renaming || savingName) return;
    const next = renaming.name.trim();
    if (!next) return setError('Enter an app name.');
    setSavingName(true);
    setError('');
    try {
      await rename(renaming.id, next);
      setRenaming(undefined);
    } catch (failure) { setError((failure as Error).message); }
    finally { setSavingName(false); }
  }

  async function moveToTrash() {
    if (deleting || !removal) return;
    const { id } = removal;
    setRemoval(undefined);
    setDeleting(id);
    setError('');
    try {
      await port.remove(id);
      setApps(current => current.filter(app => app.id !== id));
      refresh();
    } catch (failure) { setError((failure as Error).message); }
    finally { setDeleting(undefined); }
  }

  return { apps, loading, creating, showForm, setShowForm, name, setName, platform, setPlatform, error, loadError, create, rename, deleting, moveToTrash, refresh,
    renaming, savingName, saveName, editName, changeName: (value: string) => {
      if (renaming) setRenaming({ id: renaming.id, name: value.slice(0, 80) });
    },
    removal, setRemoval, displayName: (app: AppSummary) => appDisplayName(app, apps) };
}
