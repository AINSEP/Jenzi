import { describeFrameFailure, useProjectFrame } from './ProjectFrame.hooks';
import type { Project } from '../types';
import type { ViewKind } from './ProjectView.hooks';
import type { ProjectHistory } from './project-navigation';
import type { WebviewTag } from 'electron';

/**
 * One embedded app (Admin or Vibecoding) for one project, rendered as a real Electron `<webview>`.
 * The nested app must not share the supervisor renderer process; `<webview>` runs its guest in a
 * separate process by construction. `partition` further scopes cookies/storage per project and
 * app, so a project's workspace session never bleeds into its own Admin session
 * (or into another project entirely) — deliberately in-memory (no `persist:` prefix), since these
 * are local dev projects with no reason to keep a signed-in session across app restarts.
 *
 * Requires `webviewTag: true` on the host `BrowserWindow`'s `webPreferences` — set on the
 * main-process side of this build, not here; flagged to that agent directly.
 */
export interface ProjectFrameProps {
  readonly project: Project;
  readonly view: ViewKind;
  readonly url: string;
  readonly hidden: boolean;
  readonly onNavigation: (view: ViewKind, url: string, history: ProjectHistory) => void;
  readonly onGuestChange: (view: ViewKind, guest: WebviewTag | null) => void;
}

export function ProjectFrame({ project, view, url, hidden, onNavigation, onGuestChange }: ProjectFrameProps) {
  const { webviewRef, loading, failure } = useProjectFrame({ view, onNavigation, onGuestChange });
  const failureCopy = failure ? describeFrameFailure({ reason: failure }) : null;

  return (
    <div className="project-frame" hidden={hidden}>
      {loading && !failureCopy && <div className="project-frame__loading">Loading…</div>}
      <webview
        ref={webviewRef}
        src={url}
        partition={`jenzi-project-${project.id}-${view}`}
        allowpopups
        className="project-frame__webview"
      />
      {/* Fully covers the webview rather than the small corner banner this replaced — a completed
          401 navigation is a real, fully-rendered page (Chromium's own JSON viewer, "Pretty-print"
          checkbox included), not blank space a corner note could sit beside honestly. */}
      {failureCopy && (
        <div className="project-frame__failure">
          <p className="project-frame__failure-title">{failureCopy.title}</p>
          <p>{failureCopy.detail}</p>
        </div>
      )}
    </div>
  );
}
