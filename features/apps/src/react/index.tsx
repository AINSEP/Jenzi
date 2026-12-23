import { useId, type ComponentType, type ReactNode } from 'react';
import { RemixIcon } from '@jini-ai/ui';
import { SiteCard } from '@jini-ai/ui/site-card';
import { Button, ConfirmDialog, IconButton, TextField } from '@jini-ai/ui-kit/react';
import { LoadFailureNotice } from '@jini-ai/ui/panel-kit';
import { appDisplayName, appKind, appKindLabels, summaryFaces, type AppPlatform, type AppSummary } from '../contract';
import { appLook } from '../look';
import { useAppsPageControls, type useApps } from './hooks';
import './look.css';
import '@jini-ai/ui/load-failure.css';

export { useApps, type AppsPort } from './hooks';
const platformOptions = [
  { value: 'react', label: 'React (web)', icon: 'computer-line', description: 'Build a web app that runs in a browser.' },
  { value: 'vue', label: 'Vue (web)', icon: 'code-s-slash-line', description: 'Start with an interactive Vue app for the browser.' },
  { value: 'expo', label: 'React Native (Expo)', icon: 'smartphone-line', description: 'Build a mobile app for iOS and Android.' },
  { value: 'linked', label: 'Web + Expo', icon: 'layout-2-line', description: 'Start with Fieldnotes, a shared task board for web and phone.' },
] as const;

/** Tovu's site-creation radio-card pattern, with the whole card as the label. */
function PlatformPicker({ value, onChange, disabled }: {
  value: AppPlatform; onChange: (platform: AppPlatform) => void; disabled: boolean;
}) {
  const id = useId();
  return <fieldset className="app-platforms new-app-section" disabled={disabled}>
    <legend id={id}>Platform</legend>
    <div className="app-platform-options" role="radiogroup" aria-labelledby={id}>
      {platformOptions.map(({ value: platform, label, icon, description }) => {
        const optionId = `${id}-${platform}`;
        return <label className="app-platform-option" key={platform}>
          <span className="app-icon" aria-hidden="true"><RemixIcon name={icon} size={18} /></span>
          <span className="app-platform-copy">
            <strong id={optionId}>{label}</strong>
            <small id={`${optionId}-description`}>{description}</small>
          </span>
          <input type="radio" name={id} value={platform} checked={value === platform}
            aria-labelledby={optionId} aria-describedby={`${optionId}-description`}
            onChange={() => onChange(platform)} />
        </label>;
      })}
    </div>
  </fieldset>;
}

/** The card's picture, drawn over Jini's placeholder tile. Decorative: the name is right below, so the
 *  initials are drawn by the stylesheet and stay out of the card's text. */
function AppCard({ app, name }: { app: AppSummary; name: string }) {
  const { initials, icon, tone, angle } = appLook(app, name);
  return <SiteCard className="app-look" data-tone={tone} data-angle={angle} name={name}
    details={app.facesError ?? appKindLabels[appKind(summaryFaces(app))]}
    overlay={<span className="app-look-mark" aria-hidden="true" data-mark={initials}><RemixIcon name={icon} size={16} /></span>} />;
}

export function AppRows({ apps, appHref }: { appHref: (app: AppSummary) => string; apps: ReturnType<typeof useApps>['apps'] }) {
  return <ul className="app-list">
    {apps.map((app) => {
      const { initials, tone, angle } = appLook(app, appDisplayName(app, apps));
      return <li key={app.id}><a className="app-row" href={appHref(app)}>
        <span className="app-icon app-look" data-tone={tone} data-angle={angle} data-mark={initials} aria-hidden="true" />
        <span><strong>{appDisplayName(app, apps)}</strong><small>{app.facesError ?? appKindLabels[appKind(summaryFaces(app))]}</small></span>
        <RemixIcon name="arrow-right-s-line" className="row-arrow" size={18} />
      </a></li>;
    })}
  </ul>;
}

export function AppsPage({ useAppsHook, appHref, Header }: {
  useAppsHook: () => ReturnType<typeof useApps>; appHref: (app: AppSummary) => string;
  Header: ComponentType<{ title: string; description?: string; actions?: ReactNode }>;
}) {
  const model = useAppsHook();
  const { createButton, prepareNameField, closeForm, cancelRename } = useAppsPageControls();
  return (
    <section className="jini-page overview-page apps-page">
      <Header title="Apps" description="Open a project or start a new React, Vue, or Expo app."
        actions={<Button ref={createButton} variant="primary" onPress={() => model.setShowForm(true)}
          disabled={model.showForm}><RemixIcon name="add-line" size={17} /> New app</Button>} />
      {model.showForm && <form className="dash-panel new-app" aria-label="New app"
        onSubmit={(event) => { event.preventDefault(); void model.create(); }}
        onKeyDown={event => {
          if (event.key !== 'Escape' || model.creating) return;
          event.preventDefault();
          closeForm(() => model.setShowForm(false));
        }}>
        <div className="new-app-section">
          <h2>App details</h2>
          <TextField label="App name" required placeholder="My app" value={model.name}
            disabled={model.creating} ref={prepareNameField}
            onValueChange={({ value }) => model.setName(value)} />
          {model.error && <p role="alert" className="page-error">{model.error}</p>}
        </div>
        <PlatformPicker value={model.platform} onChange={model.setPlatform} disabled={model.creating} />
        <footer className="new-app-actions">
          <Button variant="secondary" disabled={model.creating}
            onPress={() => closeForm(() => model.setShowForm(false))}>Cancel</Button>
          <Button variant="primary" type="submit" disabled={model.creating || !model.name.trim()}>
            {model.creating ? 'Creating…' : 'Create app'}
          </Button>
        </footer>
      </form>}
      {model.error && !model.showForm && <p role="alert" className="page-error">{model.error}</p>}
      {model.loadError && <LoadFailureNotice message="Could not load your apps." detail={model.loadError}
        onRetry={model.refresh} retryLabel="Try again" retryingLabel="Trying again…" />}
      {model.loading ? <p role="status">Loading apps…</p> : model.apps.length ? (
        <ul className="app-grid" aria-label="Your apps">
          {model.apps.map((app) => model.renaming?.id === app.id ? <li key={app.id}>
            {/* An empty card keeps the grid cell the same size while the editor lies over it. */}
            <div className="app-rename-space" aria-hidden="true"><SiteCard name={'\u00a0'} details={'\u00a0'} /></div>
            <form className="dash-panel app-rename" onSubmit={event => { event.preventDefault(); void model.saveName(); }}
              onKeyDown={event => {
                if (event.key !== 'Escape' || model.savingName) return;
                event.preventDefault();
                cancelRename(app.id, model.editName);
              }}>
              <TextField label="Rename app" ref={prepareNameField} disabled={model.savingName} value={model.renaming.name}
                onValueChange={({ value }) => model.changeName(value)} />
              <div className="jini-toolbar">
                <Button type="submit" variant="primary" disabled={model.savingName}>Save</Button>
                <Button variant="secondary" disabled={model.savingName} onPress={() => cancelRename(app.id, model.editName)}>Cancel</Button>
              </div>
            </form>
          </li> : <li key={app.id}>
            <a className="app-card-link" href={appHref(app)} aria-label={model.displayName(app)}>
              <AppCard app={app} name={model.displayName(app)} />
            </a>
            <div className="jini-site-card__actions" data-rename={app.id}>
              <IconButton label={`Rename ${model.displayName(app)}`} variant="ghost" disabled={!!model.deleting || !!model.renaming}
                onPress={() => model.editName(app)}><RemixIcon name="edit-line" size={16} /></IconButton>
              <IconButton label={`Move app to Trash · ${model.displayName(app)}`} variant="ghost" disabled={!!model.deleting || !!model.renaming}
                onPress={() => model.setRemoval(app)}>
                <RemixIcon name="delete-bin-line" size={16} />
              </IconButton>
            </div>
          </li>)}
        </ul>
      ) : !model.loadError && <section className="dash-panel empty-state">
        <span className="app-icon primary-icon"><RemixIcon name="apps-2-line" size={20} /></span>
        <h2>No apps yet</h2><p>Create an app to open its workspace.</p>
      </section>}
      <ConfirmDialog open={!!model.removal} title={`Move ${model.removal ? model.displayName(model.removal) : ''} to Trash?`}
        consequence="You can restore this app from Trash." agentMayConfirm={false} tone="danger"
        actionAccessibleNames={{ cancel: 'Cancel', confirm: 'Move to Trash' }}
        confirmLabel="Move to Trash" cancelLabel="Cancel" onConfirm={model.moveToTrash} onCancel={() => model.setRemoval(undefined)} />
    </section>
  );
}
