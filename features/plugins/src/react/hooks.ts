/** @file ALL React state for the Plugins page. Components stay thin; the client port is injected. */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { resolveActiveTabId } from '@jini-ai/core/text';
import { preparePluginUpload } from '../upload.ts';
import type { PluginPackage } from '../types.ts';
import { useAdminSurfaceFrame } from '@jini-ai/admin/screens/plugins/hooks/use-admin-surface-frame.hooks';
import type { AgentPluginSurfaceFrame } from '@jini-ai/admin/screens/plugins/AgentPluginSurfaceFrame';
import type { ComponentProps } from 'react';

export interface PluginListItem { readonly id: string; readonly name: string; readonly version: string; readonly enabled: boolean; readonly description?: string; readonly agentPlugin?: string }
/** The page's port: the shell binds it to HTTP/IPC, tests bind it to a fake. Each call has a tool twin. */
export interface PluginsClient {
  list(): Promise<readonly PluginListItem[]>;
  install(path: string): Promise<void>;
  upload?(pkg: PluginPackage): Promise<void>;
  setEnabled(id: string, enabled: boolean): Promise<void>;
  remove(id: string): Promise<void>;
}
export interface PluginsState {
  readonly status: 'idle' | 'loading' | 'ready' | 'error';
  readonly plugins: readonly PluginListItem[];
  /** Id of the plugin with a change in flight. */
  readonly busyId: string | null;
  readonly error: string | null;
}

/** Framework-free store so the logic is testable without a DOM. */
export function createPluginsController(deps: { readonly client: PluginsClient }) {
  const { client } = deps;
  let state: PluginsState = { status: 'idle', plugins: [], busyId: null, error: null };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<PluginsState>) => { state = { ...state, ...patch }; for (const listener of listeners) listener(); };
  const message = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.');

  // An earlier read can finish after the list fetched by a removal or toggle.
  let latestRead = 0;
  async function readPlugins(recovered: Partial<PluginsState>, failure: Partial<PluginsState>) {
    const ticket = ++latestRead;
    try {
      const plugins = await client.list();
      if (ticket === latestRead) set({ status: 'ready', plugins, ...recovered });
    } catch (error) {
      if (ticket === latestRead) set({ ...failure, error: message(error) });
    }
  }

  async function refresh(): Promise<void> {
    // A successful retry also retires the message the failed read left behind.
    const recovered = state.status === 'error' ? { error: null } : {};
    set({ status: state.status === 'ready' ? 'ready' : 'loading' });
    await readPlugins(recovered, { status: 'error' });
  }
  async function act(busyId: string, work: () => Promise<void>): Promise<boolean> {
    set({ busyId });
    let ok = false;
    try { await work(); ok = true; set({ error: null }); } catch (error) { set({ error: message(error) }); }
    await readPlugins({}, {});
    set({ busyId: null });
    return ok;
  }
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh,
    install: (path: string) => act('install', () => client.install(path)),
    upload: client.upload && ((pkg: PluginPackage) => act('install', () => client.upload!(pkg))),
    uploadError: (error: unknown) => set({ error: message(error) }),
    toggle: (id: string) => act(id, () => client.setEnabled(id, !state.plugins.find((plugin) => plugin.id === id)?.enabled)),
    remove: (id: string) => act(id, () => client.remove(id)),
  };
}
export type PluginsController = ReturnType<typeof createPluginsController>;

/** The one hook: subscribes a component to the controller. */
export function usePlugins(controller: PluginsController): PluginsState {
  return useSyncExternalStore(controller.subscribe, controller.getSnapshot, controller.getSnapshot);
}


type FrameProps = ComponentProps<typeof AgentPluginSurfaceFrame>;
type SurfacesPort = FrameProps['port'];
type SurfaceView = FrameProps['surface'];

export const pluginTabs = [
  { id: 'installed', label: 'Installed', icon: 'stack-line' },
  { id: 'downloaded', label: 'Downloaded', icon: 'download-line' },
  { id: 'add', label: 'Add a plugin', icon: 'upload-line' },
] as const;

export interface PluginsPanelOptions {
  client: PluginsClient;
  surfaces: SurfacesPort;
  focusedId?: string;
  /** The tab named in the page address; the host writes a chosen tab back there. */
  requestedTab: string | null;
  onTabChange: (tab: string) => void;
  onRefresh?: (listener: () => void) => () => void;
}

export function usePluginsPanel({ client, surfaces, focusedId, requestedTab, onTabChange, onRefresh }: PluginsPanelOptions) {
  const controller = useMemo(() => createPluginsController({ client }), [client]);
  const state = usePlugins(controller);
  const tab = resolveActiveTabId({ tabId: requestedTab, validIds: pluginTabs.map(item => item.id), defaultId: 'installed' });
  const setTab = (next: string) => { if (next !== tab) onTabChange(next); };
  const [expanded, setExpanded] = useState<string>();
  const [folder, setFolder] = useState('');
  const picker = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<Awaited<ReturnType<typeof preparePluginUpload>>>();
  const [reading, setReading] = useState(false);
  const [inspectedId, inspect] = useState<string>();
  const [removal, setRemoval] = useState<PluginListItem | null>(null);
  const [viewId, selectSurface] = useState<string>();
  const [listing, setListing] = useState<{ id: string; views: readonly SurfaceView[]; error?: string }>();
  useEffect(() => {
    void controller.refresh();
    return onRefresh?.(() => void controller.refresh());
  }, [controller, onRefresh]);

  const inspected = state.plugins.find(row => row.id === inspectedId);
  const enabledId = inspected?.enabled && tab !== 'add' ? inspected.id : undefined;
  useEffect(() => {
    setListing(undefined);
    selectSurface(undefined);
    if (!enabledId) return;
    let current = true;
    void surfaces.list({ pluginId: enabledId }).then(({ surfaces: views }) => {
      if (current) setListing({ id: enabledId, views });
    }, (error: unknown) => {
      if (current) setListing({ id: enabledId, views: [], error: error instanceof Error ? error.message : 'Could not open the plugin view.' });
    });
    return () => { current = false; };
  }, [enabledId, surfaces]);
  const active = enabledId && listing?.id === enabledId ? listing : undefined;
  return {
    ...state, refresh: controller.refresh, tab, focusedId, expanded, folder, inspected, removal, selectSurface,
    views: active?.views ?? [], surface: active?.views.find(view => view.id === viewId) ?? active?.views[0], surfaceError: active?.error,
    selectTab: (id: string) => { if (!reading && pluginTabs.some(tab => tab.id === id)) setTab(id); },
    canUpload: !!controller.upload, pending, reading,
    pickFolder: () => picker.current?.click(),
    folderPicker(input: HTMLInputElement | null) {
      if (input) input.webkitdirectory = true;
      picker.current = input;
    },
    async reviewFolder(input: HTMLInputElement) {
      const files = Array.from(input.files ?? []);
      input.value = '';
      if (!files.length || reading || state.busyId !== null) return;
      setReading(true);
      try { setPending(await preparePluginUpload(files)); }
      catch (error) { controller.uploadError(error); }
      finally { setReading(false); }
    },
    cancelUpload: () => setPending(undefined),
    async confirmUpload() {
      if (!pending || state.busyId !== null || !controller.upload) return;
      setPending(undefined);
      if (await controller.upload(pending.upload)) { setFolder(''); setTab('installed'); }
    },
    setFolder, inspect, closeInspect: () => inspect(undefined),
    toggleExpanded: (id: string) => setExpanded(current => current === id ? undefined : id),
    toggle: controller.toggle,
    async submit(event: FormEvent) {
      event.preventDefault();
      if (!folder.trim() || reading || pending || state.busyId !== null) return;
      if (await controller.install(folder.trim())) { setFolder(''); setTab('installed'); }
    },
    requestRemove: (row: PluginListItem) => setRemoval(row),
    cancelRemove: () => setRemoval(null),
    async confirmRemove() {
      if (!removal) return;
      await controller.remove(removal.id);
      setRemoval(null);
    },
  };
}

const themeSources = {
  '--jini-bg': '--bg', '--jini-surface': '--surface', '--jini-bg-subtle': '--surface-2',
  '--jini-text': '--fg', '--jini-text-muted': '--muted', '--jini-border': '--border',
  '--jini-primary': '--primary', '--jini-primary-ink': '--primary-ink', '--jini-link': '--accent-text',
  '--jini-font-ui': '--font-ui', '--jini-font-mono': '--font-mono', '--jini-radius-md': '--r-md',
} as const;

export const useJenziSurfaceFrame: FrameProps['useAdminSurfaceFrame'] = input =>
  useAdminSurfaceFrame({ ...input, themeSources });
