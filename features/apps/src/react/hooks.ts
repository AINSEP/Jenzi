import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppPlatform, AppSummary } from '../contract';

export interface AppsPort {
  list(signal?: AbortSignal): Promise<AppSummary[]>;
  create(name: string, platform: AppPlatform): Promise<AppSummary>;
  rename(id: string, name: string): Promise<AppSummary>;
  remove(id: string): Promise<unknown>;
}

/** The New app button returns focus after Cancel, and the name field opens ready to type. */
export function useAppsPageControls() {
  const createButton = useRef<HTMLButtonElement>(null);
  const prepareNameField = useCallback((input: HTMLInputElement | null) => {
    if (!input) return;
    input.maxLength = 80;
    input.focus();
  }, []);
  return { createButton, prepareNameField };
}

export function useApps({ port, openApp, route }: { port: AppsPort; openApp: (id: string) => void; route: string }) {
  const [refreshCount, setRefreshCount] = useState(0);
  const refresh = useCallback(() => setRefreshCount((count) => count + 1), []);
  const [apps, setApps] = useState<AppSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState<string>();
  const [creating, setCreating] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [platform, setPlatform] = useState<AppPlatform>('react');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void port.list(controller.signal).then(setApps).catch((failure: Error) => {
      if (!controller.signal.aborted) setError(failure.message);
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
      openApp(app.id);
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

  async function moveToTrash(id: string) {
    if (deleting) return;
    setDeleting(id);
    setError('');
    try {
      await port.remove(id);
      setApps(current => current.filter(app => app.id !== id));
      refresh();
    } catch (failure) { setError((failure as Error).message); }
    finally { setDeleting(undefined); }
  }

  return { apps, loading, creating, showForm, setShowForm, name, setName, platform, setPlatform, error, create, rename, deleting, moveToTrash, refresh };
}
