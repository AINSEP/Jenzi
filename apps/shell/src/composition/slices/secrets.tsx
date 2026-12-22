import { Secrets as Vault, type SecretsPort } from '@jenzi/secrets/react';
import { appDisplayName } from '../../../composition/app-catalog';
import { invoke } from '../../shared/api';
import { translateShell } from './settings';

const port: SecretsPort = {
  list: signal => invoke('secrets.list', {}, signal),
  async listProjects(signal) {
    const apps = await invoke('apps.list', {}, signal);
    return apps.map(app => ({ id: app.id, name: appDisplayName(app, apps) }));
  },
  save: input => invoke('secrets.save', input),
  remove: id => invoke('secrets.delete', { id }),
};

export const Secrets = ({ appId, appName }: { appId?: string; appName?: string }) =>
  <Vault appId={appId} appName={appName} translate={translateShell} port={port} />;
