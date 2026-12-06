import { useCallback, useEffect, useState } from 'react';
import type { AppPlatform, AppSummary, Invoke } from '../../shared/contracts';

export function useApps({ invoke, openApp, route }: { invoke: Invoke; openApp: (id: string) => void; route: string }) {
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
    void invoke('apps.list', {}, controller.signal).then(setApps).catch((failure: Error) => {
      if (!controller.signal.aborted) setError(failure.message);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [invoke, route, refreshCount]);

  async function create() {
    if (!name.trim() || creating) return;
    setCreating(true);
    setError('');
    try {
      const app = await invoke('apps.create', { name, platform });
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
    const renamed = await invoke('apps.rename', { id, name });
    setApps((current) => current.map((app) => app.id === id ? renamed : app));
    refresh();
  }, [invoke, refresh]);

  async function moveToTrash(id: string) {
    if (deleting) return;
    setDeleting(id);
    setError('');
    try {
      await invoke('apps.delete', { id });
      setApps(current => current.filter(app => app.id !== id));
      refresh();
    } catch (failure) { setError((failure as Error).message); }
    finally { setDeleting(undefined); }
  }

  return { apps, loading, creating, showForm, setShowForm, name, setName, platform, setPlatform, error, create, rename, deleting, moveToTrash, refresh };
}
