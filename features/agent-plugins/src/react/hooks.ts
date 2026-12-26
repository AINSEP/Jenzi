import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { createAgentPluginsController as createOperatorAgentPluginsController } from '@jini-ai/admin/agent-plugins';
import { resolveActiveTabId } from '@jini-ai/core/text';
import type { AgentPluginToolRow } from '../tools.ts';
import type { AgentPluginFile, AgentPluginRow, AgentPluginsClient } from '../types.ts';

export interface AgentPluginsState { rows: AgentPluginRow[]; loading: boolean; busyId: string | null; error: string; unread: boolean }

const linkedMessage = 'This plugin is also a regular plugin. Switch it on the Plugins page.';
const describe = (error: unknown) => (error as { code?: string })?.code === 'AGENT_PLUGIN_LINKED' ? linkedMessage
  : error instanceof Error ? error.message : 'Agent plugins could not complete that.';

export function createAgentPluginsController(client: AgentPluginsClient, onRefresh?: (listener: () => void) => () => void) {
  const controller = createOperatorAgentPluginsController({
    api: {
      list: async () => (await client.list()).map(row => ({
        ...row, skills: row.skills.map(({ name, summary }) => ({ name, summary: summary ?? '' })),
      })),
      install: ({ source }) => source.kind === 'local-folder'
        ? client.installFolder(source.path) : client.installZip(source.name, source.bytes),
      uninstall: ({ pluginId }) => client.uninstall(pluginId),
      setEnabled: ({ pluginId, enabled }) => client.setEnabled(pluginId, enabled),
    },
    subscribeExternalRefresh: onRefresh,
  });
  return {
    ...controller,
    subscribe: (listener: () => void) => controller.subscribe({ listener }),
    getState(): AgentPluginsState {
      const state = controller.getSnapshot();
      const error = state.actionError ?? state.refreshError;
      // The controller retains the host rows supplied by list, including the inspector's file paths.
      return { rows: (state.plugins ?? []) as AgentPluginRow[], loading: state.loading,
        busyId: state.busy ? 'mutation' : null, error: error == null ? '' : describe(error),
        unread: state.refreshError != null && state.plugins == null };
    },
    installFolder: (path: string) => controller.install({ kind: 'local-folder', path }),
    installZip: (name: string, bytes: Uint8Array) => controller.install({ kind: 'zip-upload', name, bytes }),
  };
}
export type AgentPluginsController = ReturnType<typeof createAgentPluginsController>;

const emptyState: AgentPluginsState = { rows: [], loading: true, busyId: null, error: '', unread: false };
const getEmptySnapshot = () => null;
const emptySubscribe = () => () => {};

export function useAgentPlugins(client: AgentPluginsClient, onRefresh?: (listener: () => void) => () => void) {
  const [controller, setController] = useState<AgentPluginsController>();
  const [fileError, setFileError] = useState('');
  useEffect(() => {
    const active = createAgentPluginsController(client, onRefresh);
    setController(active);
    void active.refresh();
    return () => active.dispose();
  }, [client, onRefresh]);
  useSyncExternalStore(controller?.subscribe ?? emptySubscribe, controller?.getSnapshot ?? getEmptySnapshot);
  const state = controller?.getState() ?? emptyState;
  return { ...state, error: fileError || state.error, fileError: setFileError,
    async installFolder(path: string) { setFileError(''); return controller?.installFolder(path); },
    async installZip(name: string, bytes: Uint8Array) { setFileError(''); return controller?.installZip(name, bytes); },
    setEnabled(id: string, enabled: boolean) { setFileError(''); return controller?.setEnabled(id, enabled); },
    uninstall(id: string) { setFileError(''); return controller?.uninstall(id); },
    refresh: () => controller?.refresh(),
  };
}

export const agentPluginTabs = [
  { id: 'installed', label: 'Installed', icon: 'stack-line' },
  { id: 'downloaded', label: 'Downloaded', icon: 'download-line' },
  { id: 'add', label: 'Add a plugin', icon: 'upload-line' },
] as const;

export interface AgentPluginsPanelOptions {
  client: AgentPluginsClient;
  /** The tab named in the page address; the host writes a chosen tab back there. */
  requestedTab: string | null;
  onTabChange: (tab: string) => void;
  onRefresh?: (listener: () => void) => () => void;
}

export function useAgentPluginsPanel({ client, requestedTab, onTabChange, onRefresh }: AgentPluginsPanelOptions) {
  const plugins = useAgentPlugins(client, onRefresh);
  const tab = resolveActiveTabId({ tabId: requestedTab, validIds: agentPluginTabs.map(item => item.id), defaultId: 'installed' });
  const setTab = (next: string) => { if (next !== tab) onTabChange(next); };
  const [expanded, setExpanded] = useState<string>();
  const [inspected, setInspected] = useState<AgentPluginRow>();
  const [selectedPath, selectFile] = useState<string>();
  const [folder, setFolder] = useState('');
  // Only the picked file is read. The key stops a slow earlier read from showing under another name.
  const [read, setRead] = useState<{ key: string; file?: AgentPluginFile; error?: string }>();
  const readKey = JSON.stringify([inspected?.pluginId, inspected?.archiveDigest, selectedPath]);
  useEffect(() => {
    if (!inspected || !selectedPath) return;
    let replaced = false;
    client.readFile(inspected.pluginId, selectedPath, inspected.archiveDigest).then(
      file => { if (!replaced) setRead({ key: readKey, file }); },
      error => { if (!replaced) setRead({ key: readKey, error: describe(error) }); });
    return () => { replaced = true; };
  }, [client, readKey]);
  const fileInput = useRef<HTMLInputElement>(null);
  const installed = () => { setFolder(''); setTab('installed'); };
  return {
    ...plugins, tab, expanded, inspected, folder, fileInput, setFolder, selectedPath, selectFile,
    fileRead: read?.key === readKey ? read : undefined,
    inspect(row?: AgentPluginRow) {
      setInspected(row);
      selectFile(row?.files[0]);
    },
    rows: tab === 'downloaded' ? plugins.rows.filter(row => row.origin === 'operator-installed') : plugins.rows,
    selectTab: (id: string) => { if (agentPluginTabs.some(tab => tab.id === id)) setTab(id); },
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
  };
}

export type AppAgentPluginsPort = {
  subscribe: (refresh: () => void) => () => void;
  list: (appId: string, signal: AbortSignal) => Promise<AgentPluginToolRow[]>;
  setEnabled: (appId: string, id: string, enabled: boolean) => Promise<AgentPluginToolRow>;
};

export function useAppAgentPlugins(appId: string, port: AppAgentPluginsPort) {
  const [rows, setRows] = useState<AgentPluginToolRow[]>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const [readError, setReadError] = useState('');
  const request = useRef<AbortController | undefined>(undefined);
  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const rows = await port.list(appId, controller.signal);
      if (!controller.signal.aborted) { setRows(rows); setReadError(''); }
    } catch (failure) {
      if (!controller.signal.aborted) setReadError(describe(failure));
    }
  }, [appId, port]);
  useEffect(() => {
    void refresh();
    const unsubscribe = port.subscribe(refresh);
    return () => { request.current?.abort(); unsubscribe(); };
  }, [port, refresh]);
  async function toggle(id: string, enabled: boolean) {
    setPending(true);
    setError('');
    try {
      const row = await port.setEnabled(appId, id, enabled);
      // A refresh started before this write may carry the previous switch value.
      request.current?.abort();
      setRows(current => current?.map(item => item.id === id ? row : item));
    } catch (failure) { setError(describe(failure)); }
    finally { setPending(false); }
  }
  return { rows, pending, error, readError, refresh, toggle };
}
