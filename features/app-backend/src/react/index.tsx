import { lazy, Suspense, useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { useI18n } from '@jini-ai/ui';
import { Login } from '@jini-ai/admin/screens/auth/Login';
import { secretToggleLabels } from '@jini-ai/admin/shell/components/SecretInput/SecretInput';
import type { AuthErrorNoticeProps, AuthSecretInputProps } from '@jini-ai/admin/screens/auth/auth-host-slots';
import { Badge, Button, Dialog, Notice, SecretInput } from '@jini-ai/ui-kit/react';
import type { AppBackendStatus } from '../index';
import { useMembers, useOwnerAdmin, useOwnerLogin, type AdminRequest } from './hooks';
import './owner.css';

type App = { id: string; name: string };
export type Header = ComponentType<{ kicker?: string; title: string; description?: string; actions?: ReactNode }>;
export type RecordsNavigation = { href: (entry?: string) => string; navigate: (url: string) => void };
type BackendControls = {
  status: (signal?: AbortSignal) => Promise<AppBackendStatus>;
  open: (signal?: AbortSignal) => Promise<string>;
  enable: () => Promise<unknown>;
  stop: () => Promise<unknown>;
};

const RecordAdminPane = lazy(() => import('./records').then(({ RecordAdminPane }) => ({ default: RecordAdminPane })));

const noUnsupportedSignIn = () => null;
const PrivatePassword = ({ locale, ...props }: AuthSecretInputProps) =>
  <SecretInput {...props} toggleLabels={secretToggleLabels({ label: props.label }, locale ? { locale } : {})} data-agent-private="" />;
const ErrorNotice = ({ failure }: AuthErrorNoticeProps) => <Notice tone="danger">{failure.message}</Notice>;

function People({ request }: { request: AdminRequest }) {
  const members = useMembers(request);
  const { locale } = useI18n();
  return <>
    <Button variant="primary" disabled={members.busy} onPress={members.show} agentHandle={false}>Add member</Button>
    {!members.open && members.error && <Notice tone="danger">{members.error}</Notice>}
    <ul>{members.emails.map(email => <li key={email}>{email}</li>)}</ul>
    {members.open && <Dialog open title="Add member" onClose={members.close} pending={members.busy}>
      <form onSubmit={members.add}>
        <p><label>Email <input name="email" type="email" className="jini-input" autoComplete="off" required data-agent-private="" /></label></p>
        <label htmlFor="member-password">Password</label>
        <SecretInput id="member-password" label="Password" name="password" required maxLength={512} autoComplete="new-password"
          toggleLabels={secretToggleLabels({ label: 'Password' }, { locale })} data-agent-private="" />
        {members.error && <Notice tone="danger">{members.error}</Notice>}
        <Button type="submit" variant="primary" disabled={members.busy} agentHandle={false}>Add member</Button>
      </form>
    </Dialog>}
  </>;
}

function OwnerSession({ app, section, sectionTitle, entry, records, request, Header }: {
  app: App; section: string; sectionTitle: string; entry?: string; records: RecordsNavigation; request: AdminRequest; Header: Header;
}) {
  const owner = useOwnerAdmin(app.id, request);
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
    useAdminLocaleHook={() => locale} useLoginHook={({ onLogin }) => useOwnerLogin(request, onLogin)} loadCurrentUser={owner.me}
    SecretInput={PrivatePassword} ErrorNotice={ErrorNotice} PasskeySignIn={noUnsupportedSignIn} OwnerRecoverySignIn={noUnsupportedSignIn} />;
  const signOut = <Button variant="secondary" disabled={owner.busy} agentHandle={false} onPress={() => void owner.signOut()}>Sign out</Button>;
  if (section === 'content') return <Suspense fallback={<Notice>Opening records…</Notice>}>
    <RecordAdminPane appId={app.id} record={entry} signOut={signOut} {...records} request={request} Header={Header} />
  </Suspense>;
  return <section className="jini-page">
    <Header kicker={app.name} title={sectionTitle} description="Signed in as this app’s owner."
      actions={signOut} />
    {owner.error && <Notice tone="danger">{owner.error}</Notice>}
    {section === 'people' && <People request={request} />}
    {section !== 'people' && section !== 'database' && <Notice>This Admin section does not have live actions yet.</Notice>}
    {section === 'database' && <Notice>Local data is private to this app.</Notice>}
  </section>;
}

function BackendStatus({ app, section, sectionTitle, controls, Header }: {
  app: App; section: string; sectionTitle: string; controls: BackendControls; Header: Header;
}) {
  const [status, setStatus] = useState<AppBackendStatus>();
  const [href, setHref] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function update(signal?: AbortSignal) {
    if (signal?.aborted) return;
    setFailed(false);
    try {
      const next = await controls.status(signal);
      const target = next.state === 'ready' ? await controls.open(signal) : undefined;
      if (!signal?.aborted) { setStatus(next); setHref(target); }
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
    try { await (status.state === 'ready' ? controls.stop() : controls.enable()); await update(); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  }
  return <section className="jini-page owner-backend">
    <Header kicker={app.name} title={sectionTitle} description="This app uses its own credentials and private local data." />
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
export function AppAdminPage({ app, section, sectionTitle, local, entry, records, controls, request, Header }: {
  app: App; section: string; sectionTitle: string; local: boolean; entry?: string; records: RecordsNavigation;
  controls: BackendControls; request: AdminRequest; Header: Header;
}) {
  return local ? <OwnerSession key={app.id} app={app} section={section} sectionTitle={sectionTitle}
    entry={entry} records={records} request={request} Header={Header} />
    : <BackendStatus key={`${app.id}:${section}`} app={app} section={section} sectionTitle={sectionTitle} controls={controls} Header={Header} />;
}
