import type { ComponentProps } from 'react';
import { AppsPage as Page, AppRows as Rows, useApps as useModel, type AppsPort } from '@jenzi/apps/react';
import { invoke } from '../../shared/api';
import { PageHeader } from '@jini-ai/admin/react/shell';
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
export const AppsPage = (props: Pick<ComponentProps<typeof Page>, 'useAppsHook'>) => <Page {...props} Header={PageHeader} appHref={appWorkspacePath} />;
export const AppRows = (props: Pick<ComponentProps<typeof Rows>, 'apps'>) => <Rows {...props} appHref={appWorkspacePath} />;
