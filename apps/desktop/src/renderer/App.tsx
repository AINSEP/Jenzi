import type { CSSProperties } from 'react';
import { ChatFab } from '@jini-ai/chat/react';
import { PillToolbar } from './components/PillToolbar';
import { TabStrip } from './components/TabStrip';
import { ProjectsGrid } from './components/ProjectsGrid';
import { ProjectView } from './components/ProjectView';
import { CreateProjectForm } from './components/CreateProjectForm';
import { AssistantDock } from './components/AssistantDock';
import { useProjectSupervisor, type UseProjectSupervisorResult } from './App.hooks';

/**
 * Jenzi's desktop project-supervisor shell — see `./App.hooks.ts` for everything behind it.
 *
 * If `window.jenzi` never answers `list()` at all (the bridge is missing, or the main-process half
 * of this build has not landed yet), this renders a dedicated error screen instead of an empty or
 * broken grid — the honest-degrade rule this whole build was built under.
 */
export function App() {
  const s = useProjectSupervisor();

  if (s.bridgeError !== null && s.projects === null) {
    return (
      <div className="bridge-error">
        <p>{s.bridgeError}</p>
        <button type="button" className="btn btn--primary" onClick={s.refresh}>Retry</button>
      </div>
    );
  }

  // Read by `styles/app.css`'s `.jenzi-shell--assistant-open .chat-fab` rule so the FAB's default
  // (undragged) resting spot clears the open dock — see `App.hooks.ts`'s doc on why this is a
  // measured pixel value, not a guess, and `AssistantDock.tsx`'s doc on why a CSS custom property
  // rather than a `ChatFab` prop is the mechanism: Jini's `ChatFab` (unlike Tovu's own fork) takes
  // no `avoidRightPx`.
  const shellStyle = { '--assistant-dock-w': `${s.assistantDockWidthPx}px` } as CSSProperties;

  return (
    <div
      className={`jenzi-shell${s.expanded ? ' jenzi-shell--expanded' : ''}${s.assistantOpen ? ' jenzi-shell--assistant-open' : ''}`}
      style={shellStyle}
    >
      {!s.expanded && <ShellChrome state={s} />}
      {s.actionError && (
        <div className="action-error" role="alert">
          <span>{s.actionError}</span>
          <button type="button" onClick={s.dismissActionError} aria-label="Dismiss">×</button>
        </div>
      )}
      <div className="jenzi-shell__content" hidden={s.activeTabId !== 'all' || s.expanded}>
        <ProjectsGrid
          projects={s.projects}
          startingIds={s.startingIds}
          busyIds={s.busyIds}
          onActivate={s.openOrStartProject}
          onToggleRunning={s.toggleRunning}
          onCreate={() => s.selectTab('new')}
          onRename={s.renameProject}
          onRemove={s.removeProject}
        />
      </div>
      {/* Unmounted (not merely hidden) when the operator navigates away, unlike the tabs below —
          `TabStrip.tsx`'s own doc explains why "New Website" is a real tab now; there is no reason
          for a half-filled form to survive a trip away from it, and this keeps a fresh mount as the
          simplest way to guarantee that (the token field's own DOM node included). */}
      {s.activeTabId === 'new' && !s.expanded && (
        <div className="jenzi-shell__content">
          <CreateProjectForm onCreate={s.createAndOpenProject} />
        </div>
      )}
      <OpenProjectViews state={s} />
      <AssistantControls state={s} />
    </div>
  );
}

function ShellChrome({ state: s }: { state: UseProjectSupervisorResult }) {
  // A pure render-time derivation, not state — same reasoning Tovu-Runner's own `App` uses for its
  // identical `runningCount` (`Tovu-Runner/src/renderer/App.tsx`), which is why it lives here
  // rather than in `App.hooks.ts`.
  const runningCount = (s.projects ?? []).filter((project) => project.status === 'running').length;
  return (
    <div className="jenzi-shell__chrome">
      <PillToolbar
        onRefresh={s.refresh}
        refreshing={s.refreshing}
        runningCount={runningCount}
        projectsActive={s.activeTabId === 'all'}
        onSelectProjects={() => s.selectTab('all')}
      />
      <TabStrip
        projects={s.projects ?? []}
        openTabs={s.openTabs}
        activeTabId={s.activeTabId}
        onSelect={s.selectTab}
        onClose={s.closeTab}
      />
    </div>
  );
}

function OpenProjectViews({ state: s }: { state: UseProjectSupervisorResult }) {
  return s.projects?.filter((project) => s.openTabs.includes(project.id)).map((project) => (
    <ProjectView
      key={project.id}
      project={project}
      hidden={s.activeTabId !== project.id}
      expanded={s.expanded && s.activeTabId === project.id}
      busy={s.busyIds.has(project.id)}
      onToggleRunning={() => s.toggleRunning(project)}
      onToggleExpand={s.toggleExpand}
      onOpenExternal={s.openExternal}
    />
  ));
}

function AssistantControls({ state: s }: { state: UseProjectSupervisorResult }) {
  // A floating assistant button over a project's full-window view would defeat expand mode.
  if (s.expanded) return null;
  return (
    <>
      <AssistantDock open={s.assistantOpen} dockRef={s.assistantDockRef} onClose={s.toggleAssistant} />
      <ChatFab open={s.assistantOpen} onToggle={s.toggleAssistant} label="assistant" />
    </>
  );
}
