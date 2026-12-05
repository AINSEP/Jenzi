export const workspacePath = (id: string) => `/workspace?app=${encodeURIComponent(id)}`;
export const livePreviewRoute = '/live-preview';
export const livePreviewPath = (id: string) => `${livePreviewRoute}?app=${encodeURIComponent(id)}`;
