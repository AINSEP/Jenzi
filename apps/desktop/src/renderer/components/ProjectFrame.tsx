import { describeFrameFailure, useProjectFrame } from './ProjectFrame.hooks';
import type { Project } from '../types';
import type { ViewKind } from './ProjectView.hooks';

/**
 * One embedded view (site, admin, or studio) for one project, rendered as a real Electron
 * `<webview>` — never an `<iframe>`. The embedded content is a customer's own generated app, and it
 * must never share the supervisor UI's origin or renderer process; `<webview>` runs its guest in a
 * separate process by construction, where an `<iframe>` would still execute the guest's script in
 * this same renderer's process and JS context. `partition` further scopes cookies/storage per
 * project *and* per view, so a customer's site session never bleeds into their own admin session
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
  readonly reloadToken: number;
  readonly onUrlChange: (url: string) => void;
}

export function ProjectFrame({ project, view, url, hidden, reloadToken, onUrlChange }: ProjectFrameProps) {
  const { webviewRef, loading, failure } = useProjectFrame({ reloadToken, onUrlChange });
  const failureCopy = failure ? describeFrameFailure({ reason: failure }) : null;

  return (
    <div className="project-frame" hidden={hidden}>
      {loading && !failureCopy && <div className="project-frame__loading">Loading…</div>}
      <webview
        ref={webviewRef}
        src={url}
        partition={`zana-project-${project.id}-${view}`}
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
