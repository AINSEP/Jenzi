import { Security } from '@jini-ai/admin/security/react/live/Security';
import { SecretInput } from '@jini-ai/admin/shell/components/SecretInput/SecretInput';
import { AdminKitProvider, type AdminKit, type TabBarProps } from '@jini-ai/admin/react/kit';
import { RemixIcon, useT } from '@jini-ai/ui';
import { TabBar } from '@jini-ai/ui/tab-strip';
import { Button, ConfirmDialog, SecretInput as KitSecretInput } from '@jini-ai/ui-kit/react';
import { globalScope, SecretScope, useAdminLocale, useSecretPermissions, useSecrets, type SecretsPort } from './hooks';

export type { SecretsPort } from './hooks';

const description = 'Store API keys and tokens for Jenzi or for a specific project. Saved values are never displayed.';
function Vault() {
  const t = useT();
  const s = useSecrets();
  const scopeName = (id?: string) => id ? s.apps.find(app => app.id === id)?.name ?? t('Unavailable app') : t('Jenzi (all projects)');
  return <>
    <p>{s.scope ? t('Tokens saved here apply to this app. If an app token is absent, Jenzi uses the shared token.')
      : t('Tokens saved here apply to all apps. Save an override on the app’s Secrets page.')}</p>
    <div className="jenzi-secret-tokens">{s.tokens.map(token => <section className="jini-settings-section-card jini-field-block" key={token.key}>
      <h3 className="jini-field-label">{t(token.title)}</h3>
      <p>{t(token.lead)}</p>
      <p role="status">{token.saved ? t('Saved') : t('Not saved yet')}</p>
      <details><summary>{t('How to get it')}</summary>
        <ol>{token.steps.map(step => <li key={step}>{t(step)}</li>)}</ol>
        <p><a className="text-link" href={token.link.href} target="_blank" rel="noopener noreferrer">{t(token.link.label)}</a></p>
      </details>
      <form onSubmit={event => void s.saveWellKnown(token.key, event)} onInput={event => s.noteTyped(token.key, event.currentTarget)}>
        <div className="jini-field" data-agent-ignore="">
          {/* The card's title already names the field on screen. */}
          <label className="jini-visually-hidden" htmlFor={'jenzi-token-value-' + token.key}>{t(token.saved ? 'Replace ' + token.title : token.title)}</label>
          <SecretInput className="jini-input" id={'jenzi-token-value-' + token.key} label={t(token.title)} name="value" required
            autoComplete="new-password" maxLength={16_384} disabled={s.busy || !s.available} />
        </div>
        <div className="jini-toolbar"><Button type="submit" variant={s.typed[token.key] ? 'primary' : 'secondary'} disabled={s.busy || !s.available}>{t(token.saved ? 'Replace token' : 'Save token')}</Button></div>
      </form>
    </section>)}</div>
    <form aria-label={t('Custom secret')} className="jini-settings-section-card jini-field-block" key={s.editing?.id ?? 'add'} onSubmit={s.save}
      onInput={event => s.noteTyped('custom', event.currentTarget)}>
      {s.editing ? <p>{t('Replace')} <strong>{s.editing.name}</strong> · {scopeName(s.editing.appId)}</p> : <>
        <div className="jini-field">
          <label className="jini-field-label" htmlFor="jenzi-secret-scope">{t('Scope')}</label>
          <select id="jenzi-secret-scope" name="appId" value={s.resolvingScope ? '' : s.selection} className="jini-input" disabled={s.busy || s.resolvingScope}
            aria-invalid={s.invalid === 'appId'} onChange={event => s.choose(event.currentTarget.value)}>
            <option value="" disabled>{s.resolvingScope ? t(s.error ? 'Could not load apps' : 'Loading apps…') : t('Choose a scope')}</option>
            {!s.resolvingScope && s.selection && s.selection !== globalScope && !s.selected &&
              <option value={s.selection} disabled>{t('Unavailable app')}</option>}
            <option value={globalScope}>{scopeName()}</option>
            {s.apps.map(app => <option key={app.id} value={app.id}>{app.name}</option>)}
          </select>
        </div>
        <label className="jini-field"><span className="jini-field-label">{t('Secret name')}</span>
          <input name="name" className="jini-input" required maxLength={80} autoComplete="off" disabled={s.busy} aria-invalid={s.invalid === 'name'} />
        </label>
      </>}
      <div className="jini-field" data-agent-ignore="">
        <label className="jini-field-label" htmlFor="jenzi-secret-value">{t('Secret value')}</label>
        <SecretInput className="jini-input" id="jenzi-secret-value" label={t('Secret value')} name="value" required
          autoComplete="new-password" maxLength={16_384} disabled={s.busy} aria-invalid={s.invalid === 'value'} />
      </div>
      {s.editing && <p>{t('Changing only the main value keeps additional fields. Adding fields replaces the full set of additional fields.')}</p>}
      {Array.from({ length: s.fieldCount }, (_, index) => <div key={index} className="jini-field-block" data-agent-ignore="">
        <label className="jini-field">
          <span className="jini-field-label">{t('Field name')} {index + 1}</span>
          <input name={'field-name-' + index} className="jini-input" required maxLength={80} autoComplete="off" disabled={s.busy} />
        </label>
        <div className="jini-field">
          <label className="jini-field-label" htmlFor={'jenzi-secret-extra-' + index}>{t('Field value')} {index + 1}</label>
          <SecretInput className="jini-input" id={'jenzi-secret-extra-' + index} label={t('Field value') + ' ' + (index + 1)}
            name={'field-value-' + index} required autoComplete="new-password" maxLength={16_384} disabled={s.busy} />
        </div>
      </div>)}
      <div className="jini-toolbar">
        <Button variant="secondary" disabled={s.busy || s.fieldCount >= 32} onPress={() => s.setFieldCount(s.fieldCount + 1)}>{t('Add value')}</Button>
        {s.fieldCount > 0 && <Button variant="secondary" disabled={s.busy}
          onPress={() => s.setFieldCount(s.fieldCount - 1)}>{t('Remove last value')}</Button>}
        <Button type="submit" variant={s.typed.custom ? 'primary' : 'secondary'} disabled={s.busy}>{t('Save secret')}</Button>
        {s.editing && <Button variant="secondary" onPress={() => s.setEditing(undefined)}>{t('Cancel')}</Button>}
      </div>
      {s.error && <p className="page-error" role="alert">{t(s.error)}</p>}
    </form>
    {s.rows.length > 0 && <div className="table-scroll">
      <table className="list-table">
        <thead><tr><th>{t('Secret name')}</th><th>{t('Scope')}</th><th>{t('Value')}</th><th>{t('Actions')}</th></tr></thead>
        <tbody>{s.rows.map(row => <tr key={row.id}>
          <th scope="row">{row.name}</th>
          <td>{scopeName(row.appId)}</td>
          <td aria-label={t('Saved value hidden')}>••••••••</td>
          <td><div className="jini-toolbar">
            <Button variant="secondary" disabled={s.busy} onPress={() => s.setEditing(row)}>{t('Replace')}</Button>
            <Button variant="secondary" disabled={s.busy} attrs={{ 'aria-label': `${t('Delete')} ${row.name} · ${scopeName(row.appId)}` }}
              onPress={() => s.setRemoval(row)}>{t('Delete')}</Button>
          </div></td>
        </tr>)}</tbody>
      </table>
    </div>}
    <ConfirmDialog open={!!s.removal} title={`${t('Delete')} ${s.removal?.name ?? ''} · ${scopeName(s.removal?.appId)}?`}
      agentMayConfirm={false} actionAccessibleNames={{ cancel: t('Cancel'), confirm: t('Delete') }}
      consequence={t('The saved value and additional fields will be permanently deleted.')}
      confirmLabel={t('Delete')} cancelLabel={t('Cancel')} tone="danger" onConfirm={s.remove} onCancel={() => s.setRemoval(undefined)} />
  </>;
}

const keyIcon = ({ size }: { size: number }) => <RemixIcon name="key-2-line" size={size} />;
const absent = () => null;
// Jini's screen always draws its tab bar; Jenzi shows one panel, and a single tab is nothing to switch.
const tabs = (props: TabBarProps) => props.tabs.length > 1 ? <TabBar {...props} /> : null;
const adminKit = { components: { SecretInput: KitSecretInput } } satisfies { [Key in keyof AdminKit]?: Partial<AdminKit[Key]> };
const securityKit = { TabBar: tabs, AccessTokensIcon: keyIcon, SiteKeyIcon: keyIcon };
const securityPanels = { AccessTokens: Vault, SiteKey: absent, Totp: absent, RecoveryCodes: absent, Passkeys: absent };
// Use the bound screen's underlying layout without requiring unused CMS access-token and site-key controllers.
export function Secrets({ appId, appName, translate, port }: { appId?: string; appName?: string; translate: (copy: { locale: string; key: string }) => string; port: SecretsPort }) {
  function securityCopy({ locale, key }: { locale: string; key: string }) {
    if (key === 'Operations' && appName) return appName;
    const copyKey = key === 'Operations' ? 'Administration' : key.startsWith('One place to see') ? description : key;
    return translate({ locale, key: copyKey });
  }
  return <SecretScope.Provider key={appId ?? 'global'} value={{ appId, port }}><div className="jenzi-secrets"><AdminKitProvider kit={adminKit as unknown as AdminKit}><Security useAdminLocaleHook={useAdminLocale} useSecurityPermissionsHook={useSecretPermissions}
    kit={securityKit} panels={securityPanels} copy={{ t: securityCopy, headerHandleLabel: 'Secrets', accessTokensHandleLabel: 'Saved secrets' }}
    onTabChange={() => {}} /></AdminKitProvider></div></SecretScope.Provider>;
}
