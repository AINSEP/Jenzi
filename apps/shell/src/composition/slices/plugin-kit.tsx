import type { ReactNode } from 'react';
import { AdminKitProvider, type AdminFileTreeProps, type AdminKit } from '@jini-ai/admin/react/kit';
import { CodeWithLines, CodeWrapToggle, FileTree, Icon, RemixIcon, SettingsDialogShell, useCodeWrap, useFileTree, useT } from '@jini-ai/ui';
import { InfoTip, SeeMore, infoTipBubbleStyle, useInfoTip } from '@jini-ai/ui/admin-widgets';
import { useCachedLoader, useFetchMutation, useFetchQuery, useFetchQueryScope, useInvalidate } from '@jini-ai/ui/fetch-query';
import { ErrorNotice, useFocusTrap } from '@jini-ai/ui/panel-kit';
import { PreviewModalShell } from '@jini-ai/ui/preview-modal-shell';
import { useConfirmController } from '@jini-ai/ui-kit/react';
import { useNativeDialog } from '@jini-ai/ui-kit/react/native';
import { adminSurfaceActionResponse, adminSurfaceFrameAttributes, adminSurfaceInitMessage, adminSurfaceThemeMessage,
  createAdminSurfaceMount, openAdminSurfaceLink, readAdminSurfaceResize, readAdminSurfaceTheme,
  validateAdminSurfaceMessage } from '@jini-ai/agent-plugins/admin-surfaces';
import { useSchemeHighlighter } from '../../shared/code-highlighter-hooks';
import '../../styles/plugin-files.css';

function PackageTree(props: AdminFileTreeProps) {
  return <FileTree {...props} hooks={{ useFileTree }} />;
}

// The provider keeps the first kit it gets, so the component, not the kit value, follows the light or dark mode.
function SchemeCodeWithLines(props: Parameters<typeof CodeWithLines>[0]) {
  const highlighter = useSchemeHighlighter();
  return <CodeWithLines {...props} highlighter={highlighter} />;
}

const kit = {
  fileTree: { FileTree: PackageTree },
  components: { Icon, InfoTip, RemixIcon, SettingsDialogShell, ErrorNotice, PreviewModalShell, CodeWithLines: SchemeCodeWithLines, CodeWrapToggle, SeeMore },
  // PackageFilesModal always mounts its unsaved-changes question, which needs the last two.
  hooks: { useInfoTip, useFocusTrap, useCodeWrap, useT, useConfirmController, useNativeDialog },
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
