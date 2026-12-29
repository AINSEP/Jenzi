import type { ComponentProps } from 'react';
import { AppRows as Rows, useApps as useModel, type AppsPort } from '@jenzi/apps/react';
import { invoke } from '../../shared/api';
import { workspacePath } from '../../shared/paths';
import type { AppSummary } from '../../shared/contracts';

export const appWorkspacePath = (app: AppSummary) => workspacePath(app.slug ?? app.id);

const port: AppsPort = {
  list: signal => invoke('apps.list', {}, signal),
  create: (name, platform) => invoke('apps.create', { name, platform, ...(platform === 'expo' && { phoneStarter: true }) }),
  rename: (id, name) => invoke('apps.rename', { id, name }),
  remove: id => invoke('apps.delete', { id }),
};

export const useApps = (props: Omit<Parameters<typeof useModel>[0], 'port'>) => useModel({ ...props, port });
export const AppRows = (props: Pick<ComponentProps<typeof Rows>, 'apps'>) => <Rows {...props} appHref={appWorkspacePath} />;
