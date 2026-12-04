import { StatusDot } from './StatusDot';
import { ProjectFrame } from './ProjectFrame';
import { ArrowLeft, ArrowRight, Refresh, ExternalLink, Expand, Shrink } from './icons';
import { VIEW_KINDS, useProjectView, type ViewKind } from './ProjectView.hooks';
import { describeStatusDetail } from '../data/statusCopy';
import type { Project } from '../types';

const VIEW_LABEL: Record<ViewKind, string> = { admin: 'Admin', vibecoding: 'Vibecoding' };

/**
 * A project's own tab: its toolbar, then that project embedded below it. Stays mounted for as long
 * as its tab is open (see `hidden`) — `../App.tsx` hides rather than unmounts a background tab, so
 * switching away and back never reloads an embedded view or loses `../ProjectView.hooks.ts`'s state.
 *
 * The switcher owns the two applications hosted by Desktop: Admin and Vibecoding. Vibecoding's
 * Preview tab can fill its viewport, so a second Desktop-level Site view would duplicate it.
 */
export interface ProjectViewProps {
  readonly project: Project;
  readonly hidden: boolean;
  readonly expanded: boolean;
  readonly busy: boolean;
  readonly onToggleRunning: () => void;
  readonly onToggleExpand: () => void;
  readonly onOpenExternal: (url: string) => void;
}

export function ProjectView({
  project, hidden, expanded, busy, onToggleRunning, onToggleExpand, onOpenExternal,
}: ProjectViewProps) {
  const {
    activeView, setActiveView, visitedViews, startingElapsed, reloadActiveView,
    goBackActiveView, goForwardActiveView, historyByView, liveUrls, reportNavigation, registerGuest,
  } = useProjectView(project);

  const declaredUrl = project.urls?.[activeView] ?? null;
  const currentUrl = liveUrls[activeView] ?? declaredUrl;

  return (
    <div className="project-view" hidden={hidden}>
      {!expanded && (
        <div className="project-toolbar">
          <div className="project-toolbar__nav" aria-label="Page navigation">
            <button
              type="button"
              className="icon-btn"
              title="Back"
              aria-label="Back"
              onClick={goBackActiveView}
              disabled={!historyByView[activeView].canGoBack}
            >
              <ArrowLeft />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Forward"
              aria-label="Forward"
              onClick={goForwardActiveView}
              disabled={!historyByView[activeView].canGoForward}
            >
              <ArrowRight />
            </button>
            <button
              type="button"
              className="icon-btn"
              title="Reload"
              aria-label="Reload"
              onClick={reloadActiveView}
              disabled={declaredUrl === null}
            >
              <Refresh />
            </button>
          </div>
          <StatusDot
            status={project.status}
            onClick={onToggleRunning}
            disabled={busy || project.status === 'starting'}
            title={project.status === 'running' ? 'Click to stop' : 'Click to start'}
          />
          <div className="view-switcher" role="tablist">
            {VIEW_KINDS.map((view) => (
              <button
                key={view}
                type="button"
                role="tab"
                aria-selected={activeView === view}
                className={`view-switcher__seg${activeView === view ? ' view-switcher__seg--active' : ''}`}
                onClick={() => setActiveView(view)}
              >
                {VIEW_LABEL[view]}
              </button>
            ))}
          </div>
          <span className="project-toolbar__url">{currentUrl ?? '—'}</span>
          <div className="project-toolbar__actions">
            <button
              type="button"
              className="icon-btn"
              title="Open in browser"
              aria-label="Open in browser"
              onClick={() => currentUrl && onOpenExternal(currentUrl)}
              disabled={currentUrl === null}
            >
              <ExternalLink />
            </button>
            <button type="button" className="icon-btn" title="Expand" aria-label="Expand" onClick={onToggleExpand}>
              <Expand />
            </button>
          </div>
        </div>
      )}
      <div className="project-frame-area">
        {VIEW_KINDS.filter((view): view is ViewKind => visitedViews.has(view) && Boolean(project.urls?.[view])).map((view) => (
          <ProjectFrame
            key={view}
            project={project}
            view={view}
            // Non-null: filtered above to only visited views whose URL currently exists.
            url={project.urls![view]}
            hidden={view !== activeView}
            onNavigation={reportNavigation}
            onGuestChange={registerGuest}
          />
        ))}
        {declaredUrl === null && (
          <div className="project-frame-placeholder">
            <p>
              {project.status === 'starting'
                ? `Starting… ${startingElapsed}s`
                : project.status === 'failed'
                  ? (describeStatusDetail(project.statusDetail) ?? 'This project failed to start.')
                  : 'This project is not running yet.'}
            </p>
            {project.status !== 'starting' && (
              <button type="button" className="btn btn--primary" onClick={onToggleRunning} disabled={busy}>
                {project.status === 'failed' ? 'Retry' : 'Start'}
              </button>
            )}
          </div>
        )}
        {expanded && (
          <button
            type="button"
            className="project-frame-area__exit-expand"
            onClick={onToggleExpand}
            title="Exit expand (Esc)"
            aria-label="Exit expand"
          >
            <Shrink />
          </button>
        )}
      </div>
    </div>
  );
}
