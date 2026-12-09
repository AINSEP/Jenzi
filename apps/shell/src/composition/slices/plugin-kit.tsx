import type { ReactNode } from 'react';
import { AdminKitProvider, type AdminKit } from '@jini-ai/admin/react/kit';
import { CodeWithLines, CodeWrapToggle, Icon, RemixIcon, SettingsDialogShell, useCodeWrap, useT } from '@jini-ai/ui';
import { InfoTip, SeeMore, infoTipBubbleStyle, useInfoTip } from '@jini-ai/ui/admin-widgets';
import { useCachedLoader, useFetchMutation, useFetchQuery, useFetchQueryScope, useInvalidate } from '@jini-ai/ui/fetch-query';
import { useAgentPluginFileTree } from '@jini-ai/admin/agent-plugins/react';
import { ErrorNotice, useFocusTrap } from '@jini-ai/ui/panel-kit';
import { PreviewModalShell } from '@jini-ai/ui/preview-modal-shell';
import { adminSurfaceActionResponse, adminSurfaceFrameAttributes, adminSurfaceInitMessage, adminSurfaceThemeMessage,
  createAdminSurfaceMount, openAdminSurfaceLink, readAdminSurfaceResize, readAdminSurfaceTheme,
  validateAdminSurfaceMessage } from '@jini-ai/agent-plugins/admin-surfaces';

const kit = {
  components: { Icon, InfoTip, RemixIcon, SettingsDialogShell, ErrorNotice, PreviewModalShell, CodeWithLines, CodeWrapToggle, SeeMore },
  hooks: { useInfoTip, useFocusTrap, useAgentPluginFileTree, useCodeWrap, useT },
  query: { useFetchQuery, useFetchMutation, useInvalidate, useCachedLoader, useFetchQueryScope },
  values: {
    infoTipBubbleStyle, adminSurfaceActionResponse, adminSurfaceFrameAttributes, adminSurfaceInitMessage,
    adminSurfaceThemeMessage, createAdminSurfaceMount, openAdminSurfaceLink, readAdminSurfaceResize,
    readAdminSurfaceTheme, validateAdminSurfaceMessage,
  },
} satisfies { [Key in keyof AdminKit]?: Partial<AdminKit[Key]> };

/** Bind the slots used by the shared extension rows, Skills screen and Integrations tool picker. */
export function PluginKit({ children }: { children: ReactNode }) {
  return <AdminKitProvider kit={kit as unknown as AdminKit}>{children}</AdminKitProvider>;
}
