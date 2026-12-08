import { bindObservability } from '../../../../../features/observability/src/react/index.tsx';
import { ApiError } from '../../shared/api';
import { navigation } from '../../app/history.hooks';

const ObservabilityPage = bindObservability({
  async request<T>({ path }: { path: string }, options?: { init?: RequestInit }) {
    const response = await fetch('/api/admin/v1' + path, options?.init);
    if (!response.ok) throw new ApiError('Jenzi could not read local observability. Try refreshing.', response.status);
    return await response.json() as T;
  },
  describeError: ({ e, fallback }) => e instanceof ApiError ? e.message : fallback,
  replaceRoute: routePath => navigation.navigate({ base: '', routePath }, { replace: true }),
});

export default ObservabilityPage;
