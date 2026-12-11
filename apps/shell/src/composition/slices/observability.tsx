import { lazy, Suspense } from 'react';
import { ApiError } from '../../shared/api';
import { navigation } from '../../app/history.hooks';

const loadObservability = () => import('@jenzi/observability/react');
const ObservabilityPage = lazy(async () => ({ default: (await loadObservability()).bindObservability({
  async request<T>({ path }: { path: string }, options?: { init?: RequestInit }) {
    const response = await fetch('/api/admin/v1' + path, options?.init);
    if (!response.ok) {
      const refusal = await response.json().catch(() => null);
      throw new ApiError(typeof refusal?.error === 'string' ? refusal.error : 'Jenzi could not read local observability. Try refreshing.',
        response.status, typeof refusal?.code === 'string' ? refusal.code : undefined,
        typeof refusal?.errorId === 'string' ? refusal.errorId : undefined);
    }
    return await response.json() as T;
  },
  describeError: ({ e, fallback }) => e instanceof ApiError ? e.message : fallback,
  replaceRoute: routePath => navigation.navigate({ base: '', routePath }, { replace: true }),
}) }));

const MemoryChip = lazy(async () => ({ default: (await loadObservability()).MemoryChip }));

// Jini's pull port uses a delay on each reply. The owner bridge still owns the only sampler.
const memoryPorts = {
  getBridge() {
    const bridge = window.jenziMemory;
    if (!bridge?.getSnapshot) return;
    return { async getResources(request: { panelOpen: boolean }) {
      const snapshot = await bridge.getSnapshot(request).catch(() => null);
      return { snapshot, pollIntervalMs: request.panelOpen ? 5_000 : 60_000 };
    } };
  },
  get document() { return document; },
  setTimer: ({ run, delay }: { run: () => void; delay: number }) => window.setTimeout(run, delay),
  clearTimer: ({ id }: { id: number }) => window.clearTimeout(id),
};

export function ObservabilityMemorySlot({ apps }: { apps: readonly { id: string; name: string }[] }) {
  const bridge = window.jenziMemory;
  if (!bridge?.getSnapshot) return null;
  return <Suspense fallback={null}><MemoryChip apps={apps} ports={memoryPorts} stopPreview={bridge.stopPhonePreview} /></Suspense>;
}

export default ObservabilityPage;
