import { createObservabilityClient } from '@jini-ai/observability/client';
import { observationsPath } from '../../shared/paths';
import { KitErrorBoundary } from '@jini-ai/ui';
import { lazy, Suspense } from 'react';
import { formatIncidentCopy, isIncidentId } from '@jini-ai/core/errors/reporter';
import { ApiError } from '../../shared/api';
import { reportObservabilityRequest } from '../../app/browser-telemetry';
import { navigation } from '../../app/history.hooks';
import { useMemoryPorts } from './observability.hooks';

// The server refuses Clear without this header. Only the screen's confirm dialog calls clearTrace.
const data = createObservabilityClient({ baseUrl: observationsPath, fetch: (url, init) => fetch(url,
  url === `${observationsPath}/clear` ? { ...init, headers: { ...init?.headers, 'x-jenzi-confirm-clear': 'true' } } : init) },
  { reads: ['readTimings', 'readExamples', 'readTraceSpans', 'readLaunches'], clear: true });

const loadObservability = () => import('@jenzi/observability/react');
const ObservabilityPage = lazy(async () => ({ default: (await loadObservability()).bindObservability({
  readSpeed: { ...data, readTimings: data.readTimings!, readExamples: data.readExamples! },
  async request<T>({ path }: { path: string }, options?: { init?: RequestInit }) {
    const response = await fetch('/api/admin/v1' + path, options?.init).catch(async (error: unknown) => {
      if (options?.init?.signal?.aborted) throw error;
      const receipt = await reportObservabilityRequest();
      const message = 'Jenzi could not reach the local observability service. Try again.';
      throw new ApiError(formatIncidentCopy({ message, reference: receipt?.errorId }), 0, 'NETWORK_ERROR', receipt?.errorId);
    });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      // Jenzi refusals use a flat envelope. Jini route failures carry error.message and error.requestId.
      const refusal = body?.error && typeof body.error === 'object' ? body.error : body;
      const message = typeof body?.error === 'string' ? body.error : refusal?.message;
      const reference = isIncidentId(refusal?.errorId) ? refusal.errorId : refusal?.requestId;
      const errorId = isIncidentId(reference) ? reference : undefined;
      const copy = typeof message === 'string' && message.trim() ? message : 'Jenzi could not read local observability. Try refreshing.';
      throw new ApiError(errorId && !copy.includes(errorId) ? formatIncidentCopy({ message: copy, reference: errorId }) : copy,
        response.status, typeof refusal?.code === 'string' ? refusal.code : undefined, errorId);
    }
    return await response.json() as T;
  },
  describeError: ({ e, fallback }) => e instanceof ApiError ? e.message : fallback,
  replaceRoute: routePath => navigation.navigate({ base: '', routePath }, { replace: true }),
}) }));

const MemoryChip = lazy(async () => ({ default: (await loadObservability()).MemoryChip }));

export function ObservabilityMemorySlot({ apps }: { apps: readonly { id: string; name: string }[] }) {
  const ports = useMemoryPorts();
  if (!ports) return null;
  return <KitErrorBoundary recoverLoad appName="Jenzi"><Suspense fallback={null}><MemoryChip apps={apps} ports={ports} stopPreview={ports.stopPreview} /></Suspense></KitErrorBoundary>;
}

export default ObservabilityPage;
