import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import type { AgentPluginRow, AgentPluginsClient } from '../types.ts';

export interface AgentPluginsState { rows: AgentPluginRow[]; loading: boolean; busyId: string | null; error: string }

const linkedMessage = 'This plugin is also a regular plugin. Switch it on the Plugins page.';
const describe = (error: unknown) => (error as { code?: string })?.code === 'AGENT_PLUGIN_LINKED' ? linkedMessage
  : error instanceof Error ? error.message : 'Agent plugins could not complete that.';

/** The state behind the page, with no React in it: every change reloads from the server, so a refused toggle never sticks. */
export function createAgentPluginsController(client: AgentPluginsClient) {
  let state: AgentPluginsState = { rows: [], loading: true, busyId: null, error: '' };
  const listeners = new Set<() => void>();
  const set = (patch: Partial<AgentPluginsState>) => { state = { ...state, ...patch }; listeners.forEach(listener => listener()); };

  async function refresh() {
    try { set({ rows: await client.list(), loading: false }); } catch (error) { set({ loading: false, error: describe(error) }); }
  }
  async function act(busyId: string | null, work: () => Promise<void>) {
    set({ busyId, error: '' });
    let ok = false;
    try { await work(); ok = true; } catch (error) { set({ error: describe(error) }); }
    await refresh();
    set({ busyId: null });
    return ok;
  }
  return {
    getState: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    refresh,
    fileError: (error: string) => set({ error }),
    setEnabled: (id: string, enabled: boolean) => act(id, () => client.setEnabled(id, enabled)),
    installFolder: (path: string) => act('install', () => client.installFolder(path)),
    installZip: (name: string, bytes: Uint8Array) => act('install', () => client.installZip(name, bytes)),
    uninstall: (id: string) => act(id, () => client.uninstall(id)),
  };
}
export type AgentPluginsController = ReturnType<typeof createAgentPluginsController>;

export function useAgentPlugins(client: AgentPluginsClient, onRefresh?: (listener: () => void) => () => void) {
  const controller = useMemo(() => createAgentPluginsController(client), [client]);
  const state = useSyncExternalStore(controller.subscribe, controller.getState);
  useEffect(() => {
    void controller.refresh();
    return onRefresh?.(() => void controller.refresh());
  }, [controller, onRefresh]);
  return { ...state, ...controller };
}


export const agentPluginTabs = [
  { id: 'installed', label: 'Installed', icon: 'stack-line' },
  { id: 'downloaded', label: 'Downloaded', icon: 'download-line' },
  { id: 'add', label: 'Add a plugin', icon: 'upload-line' },
  { id: 'marketplace', label: 'Marketplace', icon: 'store-2-line' },
] as const;

export function useAgentPluginsPanel(client: AgentPluginsClient, onRefresh?: (listener: () => void) => () => void) {
  const plugins = useAgentPlugins(client, onRefresh);
  const [tab, setTab] = useState('installed');
  const [expanded, setExpanded] = useState<string>();
  const [inspected, setInspected] = useState<AgentPluginRow>();
  const [folder, setFolder] = useState('');
  const [removal, setRemoval] = useState<AgentPluginRow>();
  const fileInput = useRef<HTMLInputElement>(null);
  const installed = () => { setFolder(''); setTab('installed'); };
  return {
    ...plugins, tab, expanded, inspected, folder, removal, fileInput, setFolder, setInspected,
    rows: tab === 'downloaded' ? plugins.rows.filter(row => row.origin === 'operator-installed') : plugins.rows,
    selectTab: (id: string) => { if (agentPluginTabs.some(tab => tab.id === id && tab.id !== 'marketplace')) setTab(id); },
    toggleExpanded: (id: string) => setExpanded(current => current === id ? undefined : id),
    async submit(event: FormEvent) {
      event.preventDefault();
      if (folder.trim() && await plugins.installFolder(folder.trim())) installed();
    },
    pickZip: () => fileInput.current?.click(),
    async addZip(file: File | undefined) {
      if (!file) return;
      if (fileInput.current) fileInput.current.value = '';
      // JSON carries base64, in addition to the tool envelope, under the shell's 512,000-byte cap.
      if (file.size > 383_900) {
        plugins.fileError('This ZIP is too large to upload under the 512,000-byte request limit. Use a local folder or ZIP path.');
        return;
      }
      try { if (await plugins.installZip(file.name, new Uint8Array(await file.arrayBuffer()))) installed(); }
      catch (error) { plugins.fileError(describe(error)); }
    },
    requestRemove: setRemoval,
    cancelRemove: () => setRemoval(undefined),
    async confirmRemove() {
      if (!removal) return;
      await plugins.uninstall(removal.pluginId);
      setRemoval(undefined);
    },
  };
}
