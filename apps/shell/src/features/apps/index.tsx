import { useCallback, useRef } from 'react';
import { RemixIcon } from '@jini-ai/ui';
import { SiteCard } from '@jini-ai/ui/site-card';
import { Button, Select, TextField } from '@jini-ai/ui-kit/react';
import { appPlatforms } from '../../shared/contracts';
import { PageHeader } from '../../shared/PageHeader';
import { workspacePath } from '../../shared/paths';
import type { useApps } from './hooks';

export { useApps } from './hooks';
const platformOptions = Object.entries(appPlatforms).map(([value, label]) => ({ value, label }));

export function AppRows({ apps }: { apps: ReturnType<typeof useApps>['apps'] }) {
  return <ul className="app-list">
    {apps.map((app) => <li key={app.id}><a className="app-row" href={workspacePath(app.id)}>
      <span className="app-icon"><RemixIcon name="code-s-slash-line" size={17} /></span>
      <span><strong>{app.name}</strong><small>{appPlatforms[app.platform]}</small></span>
      <RemixIcon name="arrow-right-s-line" className="row-arrow" size={18} />
    </a></li>)}
  </ul>;
}

export function AppsPage({ useAppsHook }: { useAppsHook: () => ReturnType<typeof useApps> }) {
  const model = useAppsHook();
  const createButton = useRef<HTMLButtonElement>(null);
  const prepareNameField = useCallback((input: HTMLInputElement | null) => {
    if (!input) return;
    input.maxLength = 80;
    input.focus();
  }, []);
  return (
    <section className="jini-page overview-page apps-page">
      <PageHeader title="Apps" description="Open a project or start a new React or Expo app."
        actions={<Button ref={createButton} variant="primary" onPress={() => model.setShowForm(true)}
          disabled={model.showForm}><RemixIcon name="add-line" size={17} /> New app</Button>} />
      {model.showForm && <form className="dash-panel new-app" onSubmit={(event) => { event.preventDefault(); void model.create(); }}>
        <TextField label="App name" required placeholder="My app" value={model.name}
          ref={prepareNameField}
          onValueChange={({ value }) => model.setName(value)} />
        <Select label="Platform" value={model.platform} options={platformOptions}
          onValueChange={({ value }) => { if (value === 'react' || value === 'expo') model.setPlatform(value); }} />
        <div className="new-app-actions">
          <Button variant="secondary" onPress={() => { model.setShowForm(false); requestAnimationFrame(() => createButton.current?.focus()); }}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={model.creating}>{model.creating ? 'Creating…' : 'Create app'}</Button>
        </div>
      </form>}
      {model.error && <p role="alert" className="page-error">{model.error}</p>}
      {model.loading ? <p role="status">Loading apps…</p> : model.apps.length ? (
        <ul className="app-grid" aria-label="Your apps">
          {model.apps.map((app) => <li key={app.id}>
            <a className="app-card-link" href={workspacePath(app.id)} aria-label={app.name}>
              <SiteCard name={app.name} details={appPlatforms[app.platform]} />
            </a>
          </li>)}
        </ul>
      ) : <section className="dash-panel empty-state">
        <span className="app-icon primary-icon"><RemixIcon name="apps-2-line" size={20} /></span>
        <h2>No apps yet</h2><p>Create an app to open its workspace.</p>
      </section>}
    </section>
  );
}
