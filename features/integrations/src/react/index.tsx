import type { ComponentProps } from 'react';
import { bindExternalMcpSettingsPanel, type ExternalMcpSettingsPanelProps } from '@jini-ai/mcp/react/external-mcp/ExternalMcpSettingsPanel';
import { useSavedAllowedToolNamesById } from '@jini-ai/mcp/react/external-mcp/ExternalMcpSettingsPanel.hooks';
import { useT as useKitT } from '@jini-ai/admin/react/kit';
import {
  createExternalMcpSettingsDeps, createExternalMcpSettingsHooks, createExternalMcpSettingsKit,
} from '@jini-ai/admin/screens/settings/external-mcp-settings-binding';
import { useToolPickerFilter, useToolRowHandles } from '@jini-ai/admin/screens/settings/ExternalMcpToolPicker.hooks';
import { ConfirmActionDialog } from '@jini-ai/admin/shell/components/ConfirmActionDialog';
import { Icon, sourceDisplayLabel, SourceConfigAddForm, SourceConfigItemCard, useWiredSourceConfigList } from '@jini-ai/ui';
import { InfoTip } from '@jini-ai/ui/admin-widgets';
import { useFocusTrap } from '@jini-ai/ui/panel-kit';
import { anonymousFieldSpecs, bindIntegrationsHooks, resolveAuthMode, resolveTransport, useAddForm, useAnonymousCopy, useDriftCopy,
  type IntegrationsRequest } from './hooks.ts';
import './integrations-host.css';
import './external-mcp-tool-picker.css';

const productVars = { productName: 'Jenzi' };
const AnonymousAddForm = (props: ComponentProps<typeof SourceConfigAddForm>) => <SourceConfigAddForm {...props} canTest={false} />;
const AnonymousCard = ({ capabilities, ...props }: ComponentProps<ExternalMcpSettingsPanelProps['kit']['SourceConfigItemCard']>) =>
  <SourceConfigItemCard {...props} capabilities={{ ...capabilities, canSetTrust: false }} />;
type HostHooks = Omit<ExternalMcpSettingsPanelProps['hooks'], 'useKitT' | 'useExternalMcpToolsModalEscape' | 'useExternalMcpRemoveConfirm'>;

export function bindIntegrationsPanel(request: IntegrationsRequest) {
  const { useRoster, useAdmissions, usePicker, useConnect } = bindIntegrationsHooks(request);
  const Panel = bindExternalMcpSettingsPanel({
    hooks: createExternalMcpSettingsHooks<HostHooks>({
      useTHook: useAnonymousCopy, useExternalMcpDriftCopyHook: useDriftCopy, useWiredSourceConfigListHook: useWiredSourceConfigList,
      useExternalMcpAddFormHook: useAddForm, useSavedAllowedToolNamesByIdHook: useSavedAllowedToolNamesById,
      useExternalMcpAdmissionsHook: useAdmissions, useFocusTrap,
      useConnect, useHostExternalMcpSharedChoice: () => { throw new Error('No shared connections.'); },
    }),
    // Jenzi has no shared account connections, so the shared-choice control draws nothing.
    kit: { ...createExternalMcpSettingsKit({ Icon, InfoTip, SourceConfigAddForm: AnonymousAddForm, SourceConfigItemCard: AnonymousCard, ConfirmActionDialog }),
      ExternalMcpSharedChoice: () => null },
    deps: {
      ...createExternalMcpSettingsDeps({
        sourceDisplayLabel, EXTERNAL_MCP_PRODUCT_VARS: productVars,
        pickerCollaborators: { useExternalMcpDriftCopyHook: useDriftCopy, useTHook: useKitT, productVars,
          useWiredExternalMcpToolPickerHook: usePicker, useToolRowHandlesHook: useToolRowHandles, useToolPickerFilterHook: useToolPickerFilter },
      }),
      buildExternalMcpFieldSpecs: anonymousFieldSpecs,
      resolveExternalMcpEffectiveTransport: resolveTransport, resolveExternalMcpEffectiveAuthMode: resolveAuthMode,
    },
  });
  return function IntegrationsPanel() {
    const { dependencies } = useRoster();
    return <Panel dependencies={dependencies} showTitle={false} />;
  };
}
