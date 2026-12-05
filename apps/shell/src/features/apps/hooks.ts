import { useEffect, useState } from 'react';
import type { AppSummary, Invoke } from '../../shared/contracts';

export function useApps({ invoke, openApp, onAppsPage }: { invoke: Invoke; openApp: (id: string) => void; onAppsPage: boolean }) {
  const [apps, setApps] = useState<AppSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    void invoke('apps.list', {}, controller.signal).then(setApps).catch((failure: Error) => {
      if (!controller.signal.aborted) setError(failure.message);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [invoke, onAppsPage]);

  async function create() {
    if (!name.trim() || creating) return;
    setCreating(true);
    setError('');
    try {
      const app = await invoke('apps.create', { name });
      setApps((current) => [app, ...current]);
      setName('');
      setShowForm(false);
      openApp(app.id);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setCreating(false);
    }
  }
  return { apps, loading, creating, showForm, setShowForm, name, setName, error, create };
}
