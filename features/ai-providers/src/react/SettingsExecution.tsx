import { useMemo } from 'react';
import { AgentIcon, ExecutionTab, useT } from '@jini-ai/ui';
import { Button, Notice } from '@jini-ai/ui-kit/react';
import { resolveByokFooterStatusLine } from '@jini-ai/integrations/react/admin-credentials/byok-footer-status';
import type { ExecutionConfig } from '@jini-ai/core/contracts/execution';
import { useByokModelDiscovery, useLocalAgentInventory } from './hooks.ts';
import { providerProbes, useSettingsCredential } from './settings-credential.hooks.ts';
import { presets } from '../vendor.ts';
import './settings-footer.css';

export function SettingsExecution({ value, onChange }: {
  value: ExecutionConfig; onChange: (next: ExecutionConfig) => void;
}) {
  const t = useT();
  const { config, change, credential, connected, disconnect, remove } = useSettingsCredential(value, onChange);
  const canDiscover = connected && !config.byok.apiKey.trim() && !disconnect.busy;
  const listModels = useByokModelDiscovery(config, change, canDiscover);
  const { inventory, pending, unavailable, unsupported, firstAvailable } = useLocalAgentInventory(config.mode === 'local-cli');
  // Discovery is a display default. Only a deliberate CLI or model change should pin it.
  const displayed = !config.localCli.agentId && firstAvailable
    ? { ...config, localCli: { ...config.localCli, agentId: firstAvailable } } : config;
  const update = (next: ExecutionConfig) => change(next.localCli === displayed.localCli
    ? { ...next, localCli: config.localCli } : next);
  const scope = pending ? t('Still scanning for local CLIs…')
    : unavailable.length ? t('Unavailable on this machine') + ' · ' + unavailable.join(', ') : undefined;
  // The Jini tab rechecks discovery when the port changes. Only a matching committed key (not the
  // draft) enables it. A keyless mount still uses the provider's normal local CLI controls.
  const port = useMemo(() => ({
    ...inventory, testConnection: providerProbes.testConnection,
    ...(listModels ? { listModels } : {}),
  }), [inventory, listModels]);
  const { saveState, canSaveKey, stored, storedKeyIsForOtherEndpoint, saveKey } = credential;
  const saving = saveState.status === 'saving';
  const statusLine = resolveByokFooterStatusLine({ status: saveState.status, isStored: stored?.isSet ?? false, copy: {
    saving: t('Saving…'), saved: t('Saved locally, encrypted.'), stored: t('A key is saved for this provider.'),
    otherEndpoint: t('Your saved key is for a different provider.'), enterKey: t('Paste your key, then press Save key.'),
  } }, { storedKeyIsForOtherEndpoint });
  // AdminByokKeyFooter has no slot for Jenzi's Disconnect action. Reuse its Tovu footer/row classes.
  return <>
    {unsupported.map(row => <p key={row.id} className="jini-field-hint">
      {row.label} · {t('Detected, not supported yet')} · {row.unsupportedReason}
    </p>)}
    <ExecutionTab config={displayed} onConfigChange={update} port={port} presets={presets} localCliScopeLabel={scope}
    renderAgentIcon={row => <AgentIcon id={row.id} size={24} />} cliEnvFields={[]}
    canDiscoverModels={canDiscover} apiKeyStoredExternally={connected} apiKeyPlaceholder={credential.apiKeyPlaceholder}
    formFooter={!config.byok.model.trim() && <span className="jini-field-hint" role="status">{t('Pick a model')}</span>}
    apiKeyFooter={<div className="assistant-key-footer">
      <div className="assistant-key-actions">
        <button type="button" className="btn-primary" disabled={!canSaveKey || saving || disconnect.busy}
          onClick={() => void saveKey()}>{t(saving ? 'Saving…' : 'Save key')}</button>
        {stored?.isSet && <Button variant="ghost" disabled={disconnect.busy || saving}
          onPress={() => void remove()}>{t('Disconnect')}</Button>}
      </div>
      <p className="assistant-save-line">{statusLine}</p>
      {saveState.status === 'error' && <div className="save-error">{saveState.message}</div>}
      {disconnect.error && <Notice>{disconnect.error}</Notice>}
    </div>} />
  </>;
}
