import { lazy, Suspense, type ComponentType, type ReactNode } from 'react';
import { KitErrorBoundary, useI18n } from '@jini-ai/ui';
import { LoadFailureNotice } from '@jini-ai/ui/panel-kit';
import { Login } from '@jini-ai/admin/screens/auth/Login';
import { secretToggleLabels } from '@jini-ai/admin/shell/components/SecretInput/SecretInput';
import type { AuthErrorNoticeProps, AuthSecretInputProps } from '@jini-ai/admin/screens/auth/auth-host-slots';
import { Badge, Button, Dialog, Notice, SecretInput } from '@jini-ai/ui-kit/react';
import { useBackendStatus, useMembers, useOwnerAdmin, useOwnerLogin, type AdminRequest, type BackendControls } from './hooks';
import './owner.css';

type App = { id: string; name: string };
export type Header = ComponentType<{ kicker?: string; title: string; description?: string; actions?: ReactNode }>;
export type RecordsNavigation = { href: (entry?: string) => string; navigate: (url: string) => void };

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
    {members.readError && <LoadFailureNotice message={members.readError} onRetry={members.retry}
      retrying={members.busy} retryLabel="Try again" retryingLabel="Trying again…" />}
    <ul>{members.emails.map(email => <li key={email}>{email}</li>)}</ul>
    {members.open && <Dialog open title="Add member" onClose={members.close} pending={members.busy}>
      <form className="owner-member-form" onSubmit={members.add}>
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

function OwnerSession({ app, section, sectionTitle, settings, entry, records, request, Header, dataControlsHref }: {
  app: App; section: string; sectionTitle: string; settings: ReactNode; entry?: string; records: RecordsNavigation; request: AdminRequest; Header: Header; dataControlsHref: string;
}) {
  const owner = useOwnerAdmin(app.id, request);
  const { locale } = useI18n();
  if (owner.view === 'loading') return <p role="status">Loading App Admin…</p>;
  if (owner.view === 'unavailable') return <section className="jini-page">
    <Header kicker={app.name} title={sectionTitle} />
    <LoadFailureNotice message={owner.error} onRetry={owner.retry} retryLabel="Try again" retryingLabel="Trying again…" />
  </section>;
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
  if (section === 'content') return <KitErrorBoundary recoverLoad appName="Jenzi"><Suspense fallback={<Notice>Opening records…</Notice>}>
    <RecordAdminPane appId={app.id} record={entry} signOut={signOut} {...records} request={request} Header={Header} />
  </Suspense></KitErrorBoundary>;
  return <section className="jini-page">
    <Header kicker={app.name} title={sectionTitle} description="Signed in as this app’s owner."
      actions={signOut} />
    {owner.error && <Notice tone="danger">{owner.error}</Notice>}
    {section === 'people' && <People request={request} />}
    {section === 'settings' && settings}
    {section === 'database' && <div className="jini-page-actions">
      <a className="jini-btn-primary" href={dataControlsHref}>Manage local data</a>
    </div>}
  </section>;
}

function BackendStatus({ app, section, sectionTitle, settings, controls, Header }: {
  app: App; section: string; sectionTitle: string; settings: ReactNode; controls: BackendControls; Header: Header;
}) {
  const { status, href, busy, failure, retry, change } = useBackendStatus({ appId: app.id, section, controls });
  return <section className="jini-page owner-backend">
    <Header kicker={app.name} title={sectionTitle} description="This app uses its own credentials and private local data." />
    {failure && <Notice tone="danger">
      {failure.message} <code>{failure.step}</code>{failure.errorId && <> <code>{failure.errorId}</code></>}
    </Notice>}
    {failure && <Button variant="secondary" disabled={busy} onPress={retry}>Retry</Button>}
    {!status && !failure && <p role="status">Checking local data…</p>}
    {status && <div className="jini-page-actions">
      <Badge tone={status.state === 'ready' ? 'success' : 'info'}>{({ ready: 'Local data ready', disabled: 'Local data off', stopped: 'Local data stopped' })[status.state]}</Badge>
      {href && <a href={href} className="jini-btn-primary">Open local Admin</a>}
      {section === 'database' && <Button variant="secondary" disabled={busy} onPress={change}>{
        ({ ready: 'Stop local data', disabled: 'Enable local data', stopped: 'Start local data' })[status.state]}</Button>}
    </div>}
    {status?.state === 'disabled' && (section === 'people' || section === 'content') &&
      <a className="jini-btn jini-btn-secondary action-link" href={`/app-admin?app=${encodeURIComponent(app.id)}&section=database`}>Turn on local data under Database</a>}
    {section === 'settings' && settings}
  </section>;
}

/** Uses the existing App Admin route and sidebar rather than mounting another Admin shell.
 * The host supplies `settings`, because an app's name belongs to its project, not its local data. */
export function AppAdminPage({ app, section, sectionTitle, settings, local, entry, records, controls, request, Header, dataControlsHref }: {
  app: App; section: string; sectionTitle: string; settings: ReactNode; local: boolean; entry?: string; records: RecordsNavigation;
  controls: BackendControls; request: AdminRequest; Header: Header; dataControlsHref: string;
}) {
  return local ? <OwnerSession key={app.id} app={app} section={section} sectionTitle={sectionTitle} settings={settings}
    entry={entry} records={records} request={request} Header={Header} dataControlsHref={dataControlsHref} />
    : <BackendStatus key={`${app.id}:${section}`} app={app} section={section} sectionTitle={sectionTitle} settings={settings} controls={controls} Header={Header} />;
}
