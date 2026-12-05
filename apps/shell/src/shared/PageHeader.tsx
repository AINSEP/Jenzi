import type { ReactNode } from 'react';

/** Page title and optional actions in the Jini admin content frame. */
export function PageHeader({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) {
  return <header className="jini-page-header">
    <div className="jini-page-header-text">
      <h1 className="jini-page-title">{title}</h1>
      {description && <p className="jini-page-description">{description}</p>}
    </div>
    {actions}
  </header>;
}
