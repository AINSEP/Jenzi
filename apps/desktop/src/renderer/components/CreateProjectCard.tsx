import { Plus } from './icons';

/** The dashed placeholder card, always first in the grid — a second, always-visible entry point
 *  into project creation alongside the header's "+ Create website" button. Both select the "New
 *  Website" tab (`../App.tsx`'s `s.selectTab('new')`), same as `TabStrip.tsx`'s own tab. */
export interface CreateProjectCardProps {
  readonly onClick: () => void;
}

export function CreateProjectCard({ onClick }: CreateProjectCardProps) {
  return (
    <button type="button" className="project-card project-card--add" onClick={onClick}>
      <Plus size={22} />
      <span className="project-card--add__title">Add project</span>
      <span className="project-card--add__subtitle">New site on its own port</span>
    </button>
  );
}
