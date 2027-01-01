import { agentHandle, agentHandleSegment } from '@jini-ai/core/agent-handles';
import { RemixIcon } from '@jini-ai/ui';
import { appDisplayName, appKind, appKindLabels, summaryFaces, type AppSummary } from '../contract';
import { appLook } from '../look';
import type { useApps } from './hooks';
import './look.css';

// The Apps screen is `./page`, a separate entry, so the shell loads it only when that page opens.
export { useApps, type AppsPort } from './hooks';

export function AppRows({ apps, appHref }: { appHref: (app: AppSummary) => string; apps: ReturnType<typeof useApps>['apps'] }) {
  return <ul className="app-list">
    {apps.map((app) => {
      const { initials, tone, angle } = appLook(app, appDisplayName(app, apps));
      return <li key={app.id}><a className="app-row" href={appHref(app)}
        {...agentHandle({ handle: 'dashboard-app-' + agentHandleSegment({ value: app.id }) }, { role: 'link', label: 'Open app' })}>
        <span className="app-icon app-look" data-tone={tone} data-angle={angle} data-mark={initials} aria-hidden="true" />
        <span><strong>{appDisplayName(app, apps)}</strong><small>{app.facesError ?? appKindLabels[appKind(summaryFaces(app))]}</small></span>
        <RemixIcon name="arrow-right-s-line" className="row-arrow" size={18} />
      </a></li>;
    })}
  </ul>;
}
