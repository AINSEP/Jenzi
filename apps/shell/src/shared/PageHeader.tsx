import type { ReactNode } from 'react';

/** Page kicker, title, description and optional actions in the Jini admin content frame. */
export function PageHeader({ kicker, title, description, actions }: { kicker?: string; title: string; description?: string; actions?: ReactNode }) {
  return <header className="jini-page-header">
    <div className="jini-page-header-text">
      {kicker && <p className="jini-page-kicker">{kicker}</p>}
      <h1 className="jini-page-title">{title}</h1>
      {description && <p className="jini-page-description">{description}</p>}
    </div>
    {actions}
  </header>;
}
