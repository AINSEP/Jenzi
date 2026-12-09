import { Secrets as Vault, type SecretsPort } from '@jenzi/secrets/react';
import { invoke } from '../../shared/api';
import { translateShell } from './settings';

const port: SecretsPort = {
  list: signal => invoke('secrets.list', {}, signal),
  listProjects: signal => invoke('apps.list', {}, signal),
  save: input => invoke('secrets.save', input),
  remove: id => invoke('secrets.delete', { id }),
};

export const Secrets = ({ appId }: { appId?: string }) => <Vault appId={appId} translate={translateShell} port={port} />;
