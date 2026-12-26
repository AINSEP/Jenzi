import { useCallback, useEffect, useMemo } from 'react';
import { AdminApiError } from '@jini-ai/core/admin-runtime';
import { createIntegrationsApi, type IntegrationsRequestFn } from '@jini-ai/admin/screens/integrations/api/integrations-api';
import { VERSION_CONFLICT_MESSAGE } from '@jini-ai/admin/shell/lib/version-conflict';
import { t as translate } from '@jini-ai/admin/screens/settings/external-mcp-i18n';
import { EXTERNAL_MCP_DRIFT_COPY } from '@jini-ai/admin/screens/settings/external-mcp-drift-copy';
import { describeAdmissionDrift } from '@jini-ai/admin/screens/settings/external-mcp-connection-drift';
import { admissionRestartHelps } from '@jini-ai/admin/screens/settings/external-mcp-tool-drift';
import { buildExternalMcpFieldSpecs, mergeSourceUpdate } from '@jini-ai/admin/screens/settings/rules';
import { useExternalMcpOAuthConnect } from '@jini-ai/admin/screens/settings/hooks/use-external-mcp-oauth-connect.hooks';
import { useExternalMcpToolPicker } from '@jini-ai/admin/screens/settings/hooks/use-external-mcp-tool-picker.hooks';
import { useT, useWiredSourceConfigAddForm, type SourceConfigItem } from '@jini-ai/ui';
import { useFetchMutation, useFetchQuery, useInvalidate } from '@jini-ai/ui/fetch-query';
import { hasPermission, useSerialWrites } from '@jini-ai/ui/panel-kit';
import { useExternalMcp } from '@jini-ai/mcp/react/external-mcp/hooks/use-external-mcp.hooks';
import { bindExternalMcpAdmissions } from '@jini-ai/mcp/react/external-mcp/hooks/use-external-mcp-admissions.hooks';
import { useExternalMcpAddForm, useExternalMcpDriftCopy } from '@jini-ai/mcp/react/external-mcp/ExternalMcpSettingsPanel.hooks';
import type { ExternalMcpSettingsPanelProps } from '@jini-ai/mcp/react/external-mcp/ExternalMcpSettingsPanel';
import { integrationsWorkspaceId, mcpSignInMessage } from '../scope.ts';

export type IntegrationsRequest = IntegrationsRequestFn;
type PanelHooks = ExternalMcpSettingsPanelProps['hooks'];
type Picker = ExternalMcpSettingsPanelProps['deps']['pickerCollaborators'];
const isApiError = (error: unknown): error is AdminApiError => error instanceof AdminApiError;
const describeApiError = ({ e, fallback }: { e: unknown; fallback: string }) => isApiError(e) ? e.message : fallback;
export const resolveTransport = () => 'streamable_http' as const;
/** A server is added without sign-in; the store switches it to sign-in when the server asks. */
export const resolveAuthMode = (fields?: Record<string, string>) => fields?.authMode === 'oauth' ? 'oauth' as const : 'none' as const;
const useLocale = () => 'en';
const noCredential = () => '';

export const anonymousFieldSpecs: ExternalMcpSettingsPanelProps['deps']['buildExternalMcpFieldSpecs'] = (_, options) =>
  buildExternalMcpFieldSpecs({ transport: resolveTransport(), authMode: 'none' }, options)
    .filter(({ key }) => key !== 'transport' && key !== 'authMode');
const addFieldSpecs: typeof anonymousFieldSpecs = (fields, options) =>
  anonymousFieldSpecs(fields, options).filter(({ key }) => key === 'id' || key === 'url');

export function useAnonymousCopy() {
  const t = useT();
  return useCallback((key: string) => key === 'Click "Add server" to get started — pick a local command or a hosted server.'
    ? 'Add a hosted MCP server. If it asks you to sign in, sign-in starts after you save.' : t(key), [t]);
}

export function useDriftCopy() {
  const t = useExternalMcpDriftCopy({ useLocaleHook: useLocale, translate });
  return useCallback((key: string) => key === 'Changes here take effect when the assistant next restarts.'
    ? 'Tool access changes apply to the next chat turn.' : t(key), [t]);
}

export const useAddForm: PanelHooks['useExternalMcpAddFormHook'] = input =>
  useExternalMcpAddForm({ ...input, useDriftCopyHook: useDriftCopy,
    useSourceConfigAddFormHook: useWiredSourceConfigAddForm<SourceConfigItem>,
    buildFieldSpecs: addFieldSpecs, resolveTransport, resolveAuthMode });

export function bindIntegrationsHooks(request: IntegrationsRequest) {
  const api = createIntegrationsApi({ request, workspaceId: integrationsWorkspaceId });
  // Servers just added that asked for sign-in; their row starts it once.
  const pendingSignIn = new Set<string>();
  const useConnect: PanelHooks['useConnect'] = (input, options) => {
    const signIn = useExternalMcpOAuthConnect({ ...input, port: api, callbackMessageType: mcpSignInMessage }, options);
    const { connect } = signIn;
    const { serverId } = input;
    useEffect(() => {
      // Deferred so a remount cannot cancel it; only while the Save click may still open a window.
      const timer = setTimeout(() => {
        if (pendingSignIn.delete(serverId) && navigator.userActivation?.isActive !== false) void connect();
      });
      return () => clearTimeout(timer);
    }, [serverId, connect]);
    return signIn;
  };
  function useRoster() {
    const invalidate = useInvalidate();
    const port = useMemo<typeof api>(() => ({
      ...api,
      async saveExternalMcpServer({ serverId, body }) {
        const result = await api.saveExternalMcpServer({ serverId, body: { ...body, transport: resolveTransport() } });
        // Only an add carries no version; its row has not been drawn yet.
        if (!('expectedVersion' in body) && result.server.authMode === 'oauth') pendingSignIn.add(serverId);
        invalidate({ key: ['external-mcp', 'admissions'] });
        return result;
      },
      async deleteExternalMcpServer(input) {
        const result = await api.deleteExternalMcpServer(input);
        invalidate({ key: ['external-mcp', 'admissions'] });
        return result;
      },
    }), [invalidate]);
    return useExternalMcp({
      hooks: { useAdminLocaleHook: useLocale, useSerialWrites },
      deps: {
        port,
        credentialText: ({ id }) => ({ set: 'Set', saved: 'Saved', connected: 'Connected', unreachable: 'Could not reach the server.' })[id],
        formatCredentialHint: noCredential, formatCredentialHints: noCredential,
        translateCredentialMessage: ({ message }) => message, credentialDraftError: () => null,
        describeApiError, VERSION_CONFLICT_MESSAGE, isVersionConflict: ({ error }) => isApiError(error) && error.status === 409,
        translate, mergeSourceUpdate, resolveExternalMcpEffectiveAuthMode: resolveAuthMode,
        resolveExternalMcpEffectiveTransport: resolveTransport, validateExternalMcpOAuthIdentity: () => null, now: Date.now,
      },
    });
  }
  const { useWiredExternalMcpAdmissions: useAdmissions } = bindExternalMcpAdmissions({
    hooks: { useCopyHook: useDriftCopy, useFetchQuery, useFetchMutation },
    deps: {
      port: {
        getAdmissions: api.getExternalMcpAdmissions,
        me: async () => ({ effectivePermissions: ['admin.integrations.manage'] }),
        restartAssistantDaemon: async () => ({ ok: false }),
      },
      hasPermission, describeAdmissionDrift, admissionRestartHelps, driftCopy: EXTERNAL_MCP_DRIFT_COPY,
      describeApiError, isApiError, apiUnreachableCode: 'API_UNREACHABLE', requestTimeoutCode: 'REQUEST_TIMEOUT',
      setTimeout, clearTimeout, reportRestartFailure: () => {},
    },
  });
  const usePicker: Picker['useWiredExternalMcpToolPickerHook'] = deps => useExternalMcpToolPicker({
    ...deps, port: { probe: api.probeExternalMcpServer }, errors: { isApiError, describeApiError },
  });
  return { useRoster, useAdmissions, usePicker, useConnect };
}
