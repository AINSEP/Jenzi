import type { ReactNode } from 'react';
import { AdminKitProvider, type AdminFileTreeProps, type AdminKit } from '@jini-ai/admin/react/kit';
import { CodeWithLines, CodeWrapToggle, FileTree, Icon, RemixIcon, SettingsDialogShell, useCodeWrap, useFileTree, useT } from '@jini-ai/ui';
import { InfoTip, Lightbox, SeeMore, infoTipBubbleStyle, useInfoTip } from '@jini-ai/ui/admin-widgets';
import { useCachedLoader, useFetchMutation, useFetchQuery, useFetchQueryScope, useInvalidate } from '@jini-ai/ui/fetch-query';
import { ErrorNotice, useFocusTrap } from '@jini-ai/ui/panel-kit';
import { createCodeHighlighter } from '@jini-ai/ui/renderers';
import { PreviewModalShell } from '@jini-ai/ui/preview-modal-shell';
import { Badge, Button, ConfirmDialog, Dialog, IconButton, Menu, Select, TextField, useConfirmController } from '@jini-ai/ui-kit/react';
import { useNativeDialog } from '@jini-ai/ui-kit/react/native';
import { adminSurfaceActionResponse, adminSurfaceFrameAttributes, adminSurfaceInitMessage, adminSurfaceThemeMessage,
  createAdminSurfaceMount, openAdminSurfaceLink, readAdminSurfaceResize, readAdminSurfaceTheme,
  validateAdminSurfaceMessage } from '@jini-ai/agent-plugins/admin-surfaces';
import '../../styles/plugin-files.css';

function PackageTree(props: AdminFileTreeProps) {
  return <FileTree {...props} hooks={{ useFileTree }} />;
}

const kit = {
  codeHighlighter: createCodeHighlighter(),
  fileTree: { FileTree: PackageTree },
  components: { Badge, Button, ConfirmDialog, Dialog, IconButton, Lightbox, Menu, Select, TextField, Icon, InfoTip, RemixIcon, SettingsDialogShell, ErrorNotice, PreviewModalShell, CodeWithLines, CodeWrapToggle, SeeMore },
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
