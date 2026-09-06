import { ProjectCard } from './ProjectCard';
import { CreateProjectCard } from './CreateProjectCard';
import type { Project } from '../types';

/** The "All" tab's content: the "Projects" heading, the "+ Create website" button, and the card
 *  grid (dashed "Add project" placeholder first, per the design). Purely presentational — every
 *  piece of state and every handler comes from `../App.hooks.ts`. */
export interface ProjectsGridProps {
  /** `null` while the initial `list()` call is in flight. */
  readonly projects: readonly Project[] | null;
  readonly startingIds: ReadonlySet<string>;
  readonly busyIds: ReadonlySet<string>;
  readonly onActivate: (project: Project) => void;
  readonly onToggleRunning: (project: Project) => void;
  readonly onCreate: () => void;
}

export function ProjectsGrid({
  projects, startingIds, busyIds, onActivate, onToggleRunning, onCreate,
}: ProjectsGridProps) {
  return (
    <div className="projects-view">
      <div className="projects-view__header">
        <h1>Projects</h1>
        <button type="button" className="btn btn--primary" onClick={onCreate}>+ Create website</button>
      </div>
      {projects === null ? (
        <p className="projects-view__status">Loading projects…</p>
      ) : (
        <div className="projects-grid">
          <CreateProjectCard onClick={onCreate} />
          {projects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              starting={startingIds.has(project.id)}
              busy={busyIds.has(project.id)}
              onActivate={() => onActivate(project)}
              onToggleRunning={() => onToggleRunning(project)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
