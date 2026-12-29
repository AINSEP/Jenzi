import type { ComponentProps } from 'react';
import { AppsPage as Page } from '@jenzi/apps/react/page';
import { PageHeader } from '@jini-ai/admin/react/shell';
import { appWorkspacePath } from './apps';

export default function AppsPage(props: Pick<ComponentProps<typeof Page>, 'useAppsHook'>) {
  return <Page {...props} Header={PageHeader} appHref={appWorkspacePath} />;
}
