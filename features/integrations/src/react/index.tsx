import { useCallback, type ComponentProps } from 'react';
import { bindExternalMcpSettingsPanel, type ExternalMcpSettingsPanelProps } from '@jini-ai/mcp/react/external-mcp/ExternalMcpSettingsPanel';
import { useSavedAllowedToolNamesById } from '@jini-ai/mcp/react/external-mcp/ExternalMcpSettingsPanel.hooks';
import { useT as useKitT } from '@jini-ai/admin/react/kit';
import {
  createExternalMcpSettingsDeps, createExternalMcpSettingsHooks, createExternalMcpSettingsKit,
} from '@jini-ai/admin/screens/settings/external-mcp-settings-binding';
import { useToolPickerFilter, useToolRowHandles } from '@jini-ai/admin/screens/settings/ExternalMcpToolPicker.hooks';
import { ConfirmActionDialog } from '@jini-ai/admin/shell/components/ConfirmActionDialog';
import { Icon, sourceDisplayLabel, SourceConfigAddForm, SourceConfigItemCard, useT, useWiredSourceConfigList } from '@jini-ai/ui';
import { InfoTip } from '@jini-ai/ui/admin-widgets';
import { useFocusTrap } from '@jini-ai/ui/panel-kit';
import { anonymousFieldSpecs, bindIntegrationsHooks, resolveAuthMode, resolveTransport, useAddForm, useDriftCopy,
  type IntegrationsRequest } from './hooks.ts';
import './integrations-host.css';
import './external-mcp-tool-picker.css';

const productVars = { productName: 'Jenzi' };
const unavailable = async () => { throw new Error('This integration cannot sign in.'); };
const noSignIn = { state: { phase: 'idle' } as const, connect: unavailable, cancel: () => {} };
const AnonymousAddForm = (props: ComponentProps<typeof SourceConfigAddForm>) => <SourceConfigAddForm {...props} canTest={false} />;
const AnonymousCard = ({ capabilities, ...props }: ComponentProps<ExternalMcpSettingsPanelProps['kit']['SourceConfigItemCard']>) =>
  <SourceConfigItemCard {...props} capabilities={{ ...capabilities, canSetTrust: false }} />;
type HostHooks = Omit<ExternalMcpSettingsPanelProps['hooks'], 'useKitT' | 'useExternalMcpToolsModalEscape' | 'useExternalMcpRemoveConfirm'>;
function useAnonymousCopy() {
  const t = useT();
  return useCallback((key: string) => key === 'Click "Add server" to get started — pick a local command or a hosted server.'
    ? 'Add a hosted MCP server that does not require sign-in.' : t(key), [t]);
}

export function bindIntegrationsPanel(request: IntegrationsRequest) {
  const { useRoster, useAdmissions, usePicker } = bindIntegrationsHooks(request);
  const Panel = bindExternalMcpSettingsPanel({
    hooks: createExternalMcpSettingsHooks<HostHooks>({
      useTHook: useAnonymousCopy, useExternalMcpDriftCopyHook: useDriftCopy, useWiredSourceConfigListHook: useWiredSourceConfigList,
      useExternalMcpAddFormHook: useAddForm, useSavedAllowedToolNamesByIdHook: useSavedAllowedToolNamesById,
      useExternalMcpAdmissionsHook: useAdmissions, useFocusTrap,
      useConnect: () => noSignIn, useHostExternalMcpSharedChoice: () => { throw new Error('No shared connections.'); },
    }),
    kit: createExternalMcpSettingsKit({ Icon, InfoTip, SourceConfigAddForm: AnonymousAddForm, SourceConfigItemCard: AnonymousCard, ConfirmActionDialog }),
    deps: {
      ...createExternalMcpSettingsDeps({
        sourceDisplayLabel, EXTERNAL_MCP_PRODUCT_VARS: productVars,
        pickerCollaborators: { useExternalMcpDriftCopyHook: useDriftCopy, useTHook: useKitT, productVars,
          useWiredExternalMcpToolPickerHook: usePicker, useToolRowHandlesHook: useToolRowHandles, useToolPickerFilterHook: useToolPickerFilter },
      }),
      buildExternalMcpFieldSpecs: anonymousFieldSpecs, externalMcpNeedsSignIn: () => false,
      resolveExternalMcpEffectiveTransport: resolveTransport, resolveExternalMcpEffectiveAuthMode: resolveAuthMode,
    },
  });
  return function IntegrationsPanel() {
    const { dependencies } = useRoster();
    return <Panel dependencies={dependencies} showTitle={false} />;
  };
}
