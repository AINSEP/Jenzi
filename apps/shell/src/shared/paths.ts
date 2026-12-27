export const workspacePath = (id: string) => `/workspace?app=${encodeURIComponent(id)}`;
export const rendererFaultPath = '/api/admin/v1/telemetry/renderer-fault';
export const livePreviewRoute = '/live-preview';
export const livePreviewPath = (id: string) => `${livePreviewRoute}?app=${encodeURIComponent(id)}`;
export const observationsPath = '/api/admin/v1/local-observability';
export const browserObservabilityPath = '/api/admin/v1/telemetry/observability';
