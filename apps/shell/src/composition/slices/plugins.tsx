import { PluginsPage, type PluginsClient, type PluginsPanelOptions } from '@jenzi/plugins/react';
import { useT } from '@jini-ai/ui';
import { PluginKit } from './plugin-kit';
import { PageHeader } from '@jini-ai/admin/react/shell';
import { ApiError, invoke } from '../../shared/api';

const client: PluginsClient = {
  list: async () => (await invoke('plugins.list', {})).plugins,
  async install(path) { await invoke('plugins.install', { path }); },
  async upload(upload) { await invoke('plugins.install', { confirmed: true, upload }); },
  async setEnabled(id, enabled) { await invoke(enabled ? 'plugins.enable' : 'plugins.disable', { id }); },
  async remove(id) { await invoke('plugins.remove', { id }); },
};

const surfacePath = (pluginId: string) => '/api/plugins/' + encodeURIComponent(pluginId) + '/surfaces';
async function surfaceRequest<T>(url: string, input?: object): Promise<T> {
  const response = await fetch(url, input === undefined ? undefined : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  });
  const body = await response.json();
  if (!response.ok) throw new ApiError(body.error ?? 'Could not open the plugin view.', response.status);
  return body;
}
const surfaces: PluginsPanelOptions['surfaces'] = {
  list: ({ pluginId }) => surfaceRequest(surfacePath(pluginId)),
  bootstrap: ({ pluginId, surfaceId }) => surfaceRequest(surfacePath(pluginId) + '/' + encodeURIComponent(surfaceId) + '/bootstrap', {}),
  action: ({ pluginId, surfaceId, action, payload }) =>
    surfaceRequest(surfacePath(pluginId) + '/' + encodeURIComponent(surfaceId) + '/action', { action, payload }),
};

export function PluginsPanel(props: Pick<PluginsPanelOptions, 'focusedId' | 'onRefresh' | 'requestedTab' | 'onTabChange'>) {
  const t = useT();
  return <section className="jini-page jenzi-plugins-page">
    <PageHeader kicker={t('Add-ons')} title={t('Plugins')} description={t('Install and switch on local plugins with sandboxed views.')} />
    <PluginKit><PluginsPage {...props} client={client} surfaces={surfaces} /></PluginKit>
  </section>;
}
