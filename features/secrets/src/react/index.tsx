import { Security } from '@jini-ai/admin/security/react/live/Security';
import { LoadFailureNotice } from '@jini-ai/ui/panel-kit';
import { SecretInput } from '@jini-ai/admin/shell/components/SecretInput/SecretInput';
import { type TabBarProps } from '@jini-ai/admin/react/kit';
import { RemixIcon, useT } from '@jini-ai/ui';
import { TabBar } from '@jini-ai/ui/tab-strip';
import { Button, ConfirmDialog } from '@jini-ai/ui-kit/react';
import { globalScope, SecretScope, useAdminLocale, useSecretPermissions, useSecrets, type SecretsPort } from './hooks';

export type { SecretsPort } from './hooks';

const description = 'Store API keys and tokens for Jenzi or for a specific project. Saved values are never displayed.';
const reconnectNote = 'Apps connected to Cloudflare will need to reconnect.';

function Vault() {
  const t = useT();
  const s = useSecrets();
  const scopeName = (id?: string) => id ? s.apps.find(app => app.id === id)?.name ?? t('Unavailable app') : t('Jenzi (all projects)');
  return <>
    {s.readError && <LoadFailureNotice message={t(s.readError)} onRetry={s.refresh}
      retryLabel={t('Try again')} retryingLabel={t('Trying again…')} />}
    {s.available && <p>{s.scope ? t('Tokens saved here apply to all apps unless you choose this app only. An app’s own token is used first.')
      : t('Tokens saved here apply to all apps. Save an override on the app’s Secrets page.')}</p>}
    <div className="jenzi-secret-tokens">{s.tokens.map(token => <section className="jini-settings-section-card jini-field-block" key={token.key}>
      <h3 className="jini-field-label">{t(token.title)}</h3>
      <p>{t(token.lead)}</p>
      <TokenStatus s={s} token={token} />
      <details><summary>{t('How to get it')}</summary>
        <ol>{token.steps.map(step => <li key={step}>{t(step)}</li>)}</ol>
        <p><a className="text-link" href={token.link.href} target="_blank" rel="noopener noreferrer">{t(token.link.label)}</a></p>
      </details>
      <form onSubmit={event => void s.saveWellKnown(token.key, event)} onInput={event => s.noteTyped(token.key, event.currentTarget)}>
        <div className="jini-field" data-agent-ignore="">
          {/* The card's title already names the field on screen. */}
          <label className="jini-visually-hidden" htmlFor={'jenzi-token-value-' + token.key}>{t(token.saved ? 'Replace ' + token.title : token.title)}</label>
          {/* `label` names the Show/Hide button; the field itself keeps the name that says whether this replaces a token. */}
          <SecretInput className="jini-input" id={'jenzi-token-value-' + token.key} label={t(token.title)} name="value" required
            aria-label={t(token.saved ? 'Replace ' + token.title : token.title)}
            autoComplete="new-password" maxLength={16_384} disabled={s.busy || !s.available}
            onChange={() => s.beginTokenDraft(token.key, token.target)} />
        </div>
        {s.scope && <label className="jini-field"><span className="jini-field-label">{t('Used by')}</span>
          <select className="jini-input" value={token.target} disabled={s.busy || !s.available}
            onChange={event => s.chooseTokenScope(token.key, event.currentTarget.value === 'app' ? 'app' : 'all')}>
            <option value="all">{scopeName()}</option>
            <option value="app">{t('This app only')}</option>
          </select>
        </label>}
        <TokenActions s={s} token={token} />
      </form>
    </section>)}</div>
    {/* Keep the unfinished values in their own mounted inputs, outside the replacement submission. */}
    {/* Not <Activity>: it renders hidden content late, so this form would briefly keep the replacement's field label. */}
    <div hidden={!!s.editing}>
      <CustomForm s={s} scopeName={scopeName} draft="custom" fieldCount={s.addCount} setFieldCount={s.setAddCount} />
    </div>
    {s.editing && <CustomForm key={s.editing.id} s={s} scopeName={scopeName}
      draft="replace" fieldCount={s.replaceCount} setFieldCount={s.setReplaceCount} />}
    {s.shareError && <p className="page-error" role="alert">{t(s.shareError)}</p>}
    {s.rows.length > 0 && <div className="table-scroll">
      <table className="list-table">
        <thead><tr><th>{t('Secret name')}</th><th>{t('Scope')}</th><th>{t('Value')}</th><th>{t('Actions')}</th></tr></thead>
        {/* Replacing the value rotates its id. Keep the same button for the unique scope and name. */}
        <tbody>{s.rows.map(row => <tr key={JSON.stringify([row.appId, row.name])}>
          <th scope="row">{row.name}</th>
          <td>{scopeName(row.appId)}</td>
          <td aria-label={t('Saved value hidden')}>••••••••</td>
          <td><div className="jini-toolbar">
            <Button variant="secondary" disabled={s.busy} onPress={() => s.replace(row)}>{t('Replace')}</Button>
            {row.appId && <Button variant="secondary" disabled={s.busy} attrs={{ 'aria-label': `${t('Use for all apps')} ${row.name} · ${scopeName(row.appId)}` }}
              onPress={() => s.useForAllApps(row)}>{t('Use for all apps')}</Button>}
            <Button variant="secondary" disabled={s.busy} attrs={{ 'aria-label': `${t('Delete')} ${row.name} · ${scopeName(row.appId)}` }}
              onPress={() => s.setRemoval(row)}>{t('Delete')}</Button>
          </div></td>
        </tr>)}</tbody>
      </table>
    </div>}
    <SecretDialogs s={s} scopeName={scopeName} />
  </>;
}

type TokenProps = { s: SecretFields['s']; token: SecretFields['s']['tokens'][number] };

function TokenStatus({ s, token }: TokenProps) {
  const t = useT();
  return <p role="status">{!s.read ? t(s.readError ? 'Could not check whether it is saved.' : 'Loading…')
    : !s.scope ? token.saved ? t('Saved') : t('Not saved yet')
    : token.own ? t('Saved for this app') : token.wide ? t('Saved for all apps') : t('Not saved yet')}</p>;
}

function TokenScopeNotice({ token }: Pick<TokenProps, 'token'>) {
  const t = useT();
  return <span>{token.target === 'app' ? t('Will be saved for this app only.')
    : token.wide ? token.own ? t('Will replace the token other apps use. This app keeps its own.')
      : t('Will replace the token every app without its own uses.')
      : token.own ? t('Will be saved for all apps. This app keeps using its own token.') : t('Will be saved for all apps.')}</span>;
}

function TokenActions({ s, token }: TokenProps) {
  const t = useT();
  return <div className="jini-toolbar"><Button type="submit" variant={s.typed[token.key] ? 'primary' : 'secondary'} disabled={s.busy || !s.available}>{t(token.saved ? 'Replace token' : 'Save token')}</Button>
    {s.scope && s.available && <TokenScopeNotice token={token} />}
    {token.reconnect && <span>{t(reconnectNote)}</span>}
  </div>;
}

function SecretDialogs({ s, scopeName }: SecretFields) {
  const t = useT();
  return <>
    <ConfirmDialog open={!!s.removal} title={`${t('Delete')} ${s.removal?.name ?? ''} · ${scopeName(s.removal?.appId)}?`}
      agentMayConfirm={false} actionAccessibleNames={{ cancel: t('Cancel'), confirm: t('Delete') }}
      consequence={(s.removal && !s.removal.appId ? t('This removes it for every app.') + ' ' : '')
        + t('The saved value and additional fields will be permanently deleted.')}
      confirmLabel={t('Delete')} cancelLabel={t('Cancel')} tone="danger" onConfirm={s.remove} onCancel={() => s.setRemoval(undefined)} />
    <ConfirmDialog open={!!s.replacing} title={`${s.replacing?.row.name ?? ''}: ${t('a token for all apps already exists')}`}
      agentMayConfirm={false} actionAccessibleNames={{ cancel: t('Keep both'), confirm: t('Replace the all-apps one') }}
      consequence={t('Replacing deletes the saved all-apps token and every app without its own then uses this one. Keeping both changes nothing.')
        + (s.replacing?.reconnect ? ' ' + t(reconnectNote) : '')}
      confirmLabel={t('Replace the all-apps one')} cancelLabel={t('Keep both')} tone="danger"
      onConfirm={() => { if (s.replacing) void s.share(s.replacing.row, s.replacing.replaceId); }} onCancel={() => s.setReplacing(undefined)} />
  </>;
}

type SecretFields = { s: ReturnType<typeof useSecrets>; scopeName: (id?: string) => string };
type SecretActions = {
  s: SecretFields['s']; draft: 'custom' | 'replace'; fieldCount: number; setFieldCount: (count: number) => void;
};

function NewSecretFields({ s, scopeName }: SecretFields) {
  const t = useT();
  return <>
    <div className="jini-field">
      <label className="jini-field-label" htmlFor="jenzi-secret-scope">{t('Scope')}</label>
      <select id="jenzi-secret-scope" name="appId" value={s.resolvingScope ? '' : s.selection} className="jini-input" disabled={s.busy || s.resolvingScope}
        aria-invalid={s.invalid === 'appId'} onChange={event => s.choose(event.currentTarget.value)}>
        <option value="" disabled>{s.resolvingScope ? t(s.readError ? 'Could not load apps' : 'Loading apps…') : t('Choose a scope')}</option>
        {!s.resolvingScope && s.selection && s.selection !== globalScope && !s.selected &&
          <option value={s.selection} disabled>{t('Unavailable app')}</option>}
        <option value={globalScope}>{scopeName()}</option>
        {s.apps.map(app => <option key={app.id} value={app.id}>{app.name}</option>)}
      </select>
    </div>
    <label className="jini-field"><span className="jini-field-label">{t('Secret name')}</span>
      <input name="name" className="jini-input" required maxLength={80} autoComplete="off" disabled={s.busy} aria-invalid={s.invalid === 'name'}
        onChange={event => s.setNewName(event.currentTarget.value)} />
    </label>
  </>;
}

function SelectedScope({ s }: Pick<SecretFields, 's'>) {
  const t = useT();
  if (!s.hasScope) return null;
  return <span>{s.selected ? <>{t('Will be saved for this app only:')} {s.selected.name}</> : t('Will be saved for all apps.')}</span>;
}

function CustomActions({ s, draft, fieldCount, setFieldCount }: SecretActions) {
  const t = useT();
  const editing = draft === 'replace' ? s.editing : undefined;
  return <div className="jini-toolbar">
    <Button variant="secondary" disabled={s.busy || fieldCount >= 32} onPress={() => setFieldCount(fieldCount + 1)}>{t('Add value')}</Button>
    {fieldCount > 0 && <Button variant="secondary" disabled={s.busy}
      onPress={() => setFieldCount(fieldCount - 1)}>{t('Remove last value')}</Button>}
    <Button type="submit" variant={s.typed[draft] ? 'primary' : 'secondary'} disabled={s.busy}>{t('Save secret')}</Button>
    {editing ? <Button variant="secondary" onPress={s.cancelReplace}>{t('Cancel')}</Button> : <SelectedScope s={s} />}
    {(editing ? editing.cloudflare : s.newReconnects) && <span>{t(reconnectNote)}</span>}
  </div>;
}

function CustomForm({ s, scopeName, draft, fieldCount, setFieldCount }: SecretFields & SecretActions) {
  const t = useT();
  const editing = draft === 'replace' ? s.editing : undefined;
  const valueId = editing ? 'jenzi-replace-value' : 'jenzi-secret-value';
  const valueLabel = !editing && s.editing ? t('Custom secret') : t('Secret value');
  return (
    <form aria-label={t('Custom secret')} className="jini-settings-section-card jini-field-block" onSubmit={s.save} onKeyDown={s.escapeReplace}
      onInput={event => s.noteTyped(draft, event.currentTarget)}>
      {editing ? <p>{t('Replace')} <strong>{editing.name}</strong> · {scopeName(editing.appId)}</p> : <NewSecretFields s={s} scopeName={scopeName} />}
      <div className="jini-field" data-agent-ignore="">
        <label className="jini-field-label" htmlFor={valueId}>{valueLabel}</label>
        <SecretInput className="jini-input" id={valueId} ref={editing ? s.focusValue : undefined} label={valueLabel} name="value" required
          autoComplete="new-password" maxLength={16_384} disabled={s.busy} aria-invalid={s.invalid === 'value'} />
      </div>
      {editing && <p>{t('Changing only the main value keeps additional fields. Adding fields replaces the full set of additional fields.')}</p>}
      {Array.from({ length: fieldCount }, (_, index) => <div key={index} className="jini-field-block" data-agent-ignore="">
        <label className="jini-field">
          <span className="jini-field-label">{t('Field name')} {index + 1}</span>
          <input name={'field-name-' + index} className="jini-input" required maxLength={80} autoComplete="off" disabled={s.busy} />
        </label>
        <div className="jini-field">
          <label className="jini-field-label" htmlFor={valueId + '-extra-' + index}>{t('Field value')} {index + 1}</label>
          <SecretInput className="jini-input" id={valueId + '-extra-' + index} label={t('Field value') + ' ' + (index + 1)}
            name={'field-value-' + index} required autoComplete="new-password" maxLength={16_384} disabled={s.busy} />
        </div>
      </div>)}
      <CustomActions s={s} draft={draft} fieldCount={fieldCount} setFieldCount={setFieldCount} />
      {s.error && <p className="page-error" role="alert">{t(s.error)}</p>}
    </form>
  );
}

const keyIcon = ({ size }: { size: number }) => <RemixIcon name="key-2-line" size={size} />;
const absent = () => null;
// Jini's screen always draws its tab bar; Jenzi shows one panel, and a single tab is nothing to switch.
const tabs = (props: TabBarProps) => props.tabs.length > 1 ? <TabBar {...props} /> : null;
const securityKit = { TabBar: tabs, AccessTokensIcon: keyIcon, SiteKeyIcon: keyIcon };
const securityPanels = { AccessTokens: Vault, SiteKey: absent, Totp: absent, RecoveryCodes: absent, Passkeys: absent };
// Use the bound screen's underlying layout without requiring unused CMS access-token and site-key controllers.
export function Secrets({ appId, appName, translate, port }: { appId?: string; appName?: string; translate: (copy: { locale: string; key: string }) => string; port: SecretsPort }) {
  function securityCopy({ locale, key }: { locale: string; key: string }) {
    if (key === 'Operations' && appId) return appName ?? translate({ locale, key: 'App' });
    const copyKey = key === 'Operations' ? 'Administration' : key.startsWith('One place to see') ? description : key;
    return translate({ locale, key: copyKey });
  }
  return <SecretScope.Provider key={appId ?? 'global'} value={{ appId, port }}><div className="jenzi-secrets"><Security useAdminLocaleHook={useAdminLocale} useSecurityPermissionsHook={useSecretPermissions}
    kit={securityKit} panels={securityPanels} copy={{ t: securityCopy, headerHandleLabel: 'Secrets', accessTokensHandleLabel: 'Saved secrets' }}
    onTabChange={() => {}} /></div></SecretScope.Provider>;
}
