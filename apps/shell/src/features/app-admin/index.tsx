import { lazy, Suspense, useEffect, useState } from 'react';
import { useI18n } from '@jini-ai/ui';
import { Login } from '@jini-ai/admin/screens/auth/Login';
import { secretToggleLabels } from '@jini-ai/admin/shell/components/SecretInput/SecretInput';
import type { AuthErrorNoticeProps, AuthSecretInputProps } from '@jini-ai/admin/screens/auth/auth-host-slots';
import { Badge, Button, Notice, SecretInput } from '@jini-ai/ui-kit/react';
import { useOwnerAdmin, useOwnerLogin } from '../../../../../features/app-backend/src/react/hooks';
import type { AppBackendStatus } from '../../../../../features/app-backend/src/index';
import { BeingBuiltPage } from '../../shared/BeingBuiltPage';
import { PageHeader } from '../../shared/PageHeader';
import { invoke } from '../../shared/api';
import type { AppSummary } from '../../shared/contracts';
import { appAdminSections, type AppAdminSection } from '../../shared/shell-pages';
import { adminSectionCopy } from './sections';
import './owner.css';

const RecordAdminPane = lazy(() => import('./records').then(({ RecordAdminPane }) => ({ default: RecordAdminPane })));

const noUnsupportedSignIn = () => null;
const PrivatePassword = ({ locale, ...props }: AuthSecretInputProps) =>
  <SecretInput {...props} toggleLabels={secretToggleLabels({ label: props.label }, locale ? { locale } : {})} data-agent-private="" />;
const ErrorNotice = ({ failure }: AuthErrorNoticeProps) => <Notice tone="danger">{failure.message}</Notice>;

function OwnerSession({ app, section, entry, navigate }: { app: AppSummary; section: AppAdminSection; entry?: string; navigate: (url: string) => void }) {
  const owner = useOwnerAdmin(app.id);
  const { locale } = useI18n();
  if (owner.view === 'loading') return <p role="status">Loading App Admin…</p>;
  if (owner.view === 'unavailable') return <Notice tone="danger">App Admin is unavailable. Start the local data store first.</Notice>;
  if (owner.view === 'setup') return <div className="jini-login-screen"><form className="jini-login-card" onSubmit={owner.setup}>
    <h1>{app.name}</h1><p>Set a private password for the owner account.</p>
    <label htmlFor="app-owner-password">Owner password</label>
    <SecretInput id="app-owner-password" label="Owner password" name="password" required maxLength={512} autoComplete="new-password"
      toggleLabels={secretToggleLabels({ label: 'Owner password' }, { locale })} data-agent-private="" />
    {owner.error && <Notice tone="danger">{owner.error}</Notice>}
    <Button type="submit" variant="primary" disabled={owner.busy} agentHandle={false}>Set owner password</Button>
  </form></div>;
  if (owner.view === 'login') return <Login productName={app.name} onLogin={owner.signedIn}
    useAdminLocaleHook={() => locale} useLoginHook={({ onLogin }) => useOwnerLogin(app.id, onLogin)} loadCurrentUser={owner.me}
    SecretInput={PrivatePassword} ErrorNotice={ErrorNotice} PasskeySignIn={noUnsupportedSignIn} OwnerRecoverySignIn={noUnsupportedSignIn} />;
  const copy = adminSectionCopy[section];
  const signOut = <Button variant="secondary" disabled={owner.busy} agentHandle={false} onPress={() => void owner.signOut()}>Sign out</Button>;
  if (section === 'content') return <Suspense fallback={<Notice>Opening records…</Notice>}>
    <RecordAdminPane appId={app.id} record={entry} signOut={signOut} navigate={navigate} />
  </Suspense>;
  return <section className="jini-page">
    <PageHeader kicker={app.name} title={copy.title} description="Signed in as this app’s owner."
      actions={signOut} />
    {owner.error && <Notice tone="danger">{owner.error}</Notice>}
    {section !== 'database' && <Notice>This Admin section does not have live actions yet.</Notice>}
    {section === 'database' && <Notice>Local data is private to this app.</Notice>}
  </section>;
}

function BackendStatus({ app, section }: { app: AppSummary; section: AppAdminSection }) {
  const [status, setStatus] = useState<AppBackendStatus>();
  const [href, setHref] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function update(signal?: AbortSignal) {
    if (signal?.aborted) return;
    setFailed(false);
    try {
      const next = await invoke('workspace.backend_status', { id: app.id }, signal);
      const target = next.state === 'ready' ? await invoke('workspace.backend_admin', { id: app.id, section }, signal) : undefined;
      if (!signal?.aborted) { setStatus(next); setHref(target?.href); }
    } catch { if (!signal?.aborted) setFailed(true); }
  }
  useEffect(() => {
    const abort = new AbortController();
    void update(abort.signal);
    return () => abort.abort();
  }, [app.id, section]);
  async function change() {
    if (busy || !status) return;
    setBusy(true);
    try { await invoke(status.state === 'ready' ? 'workspace.backend_stop' : 'workspace.backend_enable', { id: app.id }); await update(); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return <section className="jini-page owner-backend">
    <PageHeader kicker={app.name} title={adminSectionCopy[section].title} description="This app uses its own credentials and private local data." />
    {failed && <Notice tone="danger">The local backend status could not be updated.</Notice>}
    {!status && !failed && <p role="status">Checking local data…</p>}
    {status && <div className="jini-page-actions">
      <Badge tone={status.state === 'ready' ? 'success' : 'info'}>{({ ready: 'Local data ready', disabled: 'Local data off', stopped: 'Local data stopped' })[status.state]}</Badge>
      {href && <a href={href} className="jini-btn-primary">Open local Admin</a>}
      {section === 'database' && <Button variant="secondary" disabled={busy} onPress={() => void change()}>{
        ({ ready: 'Stop local data', disabled: 'Enable local data', stopped: 'Start local data' })[status.state]}</Button>}
    </div>}
  </section>;
}

/** Uses the existing App Admin route and sidebar rather than mounting another Admin shell. */
export function AppAdminPage({ app, section = appAdminSections[0], local, entry, navigate }: {
  app: AppSummary; section?: AppAdminSection; local: boolean; entry?: string; navigate: (url: string) => void;
}) {
  if (app.platform !== 'react') return <BeingBuiltPage copy={adminSectionCopy[section]} scope={app.name}
    note="Local app data and sign-in are available for React web apps." />;
  return local ? <OwnerSession key={app.id} app={app} section={section} entry={entry} navigate={navigate} />
    : <BackendStatus key={`${app.id}:${section}`} app={app} section={section} />;
}
