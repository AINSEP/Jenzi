import { RemixIcon, useT } from '@jini-ai/ui';
import { Badge } from '@jini-ai/ui-kit/react';
import { PageHeader } from '@jini-ai/admin/react/shell';
import './being-built.css';

export type BeingBuiltPart = { name: string; icon: string; detail: string };
export type BeingBuiltCopy = { title: string; summary: string; parts: readonly BeingBuiltPart[] };

/**
 * A page for a sidebar row marked "Soon": what will be here, never controls that do nothing.
 * `scope` names whose page it is (an app's name for App admin); `note` says when it arrives.
 */
export function BeingBuiltPage({ copy, scope, note, kicker }: { copy: BeingBuiltCopy; scope?: string; note: string; kicker?: string }) {
  const t = useT();
  return <section className="jini-page overview-page being-built-page">
    <PageHeader kicker={kicker && t(kicker)} title={t(copy.title)} description={t(copy.summary)}
      actions={<Badge tone="warning" className="being-built-status">{t('Being built')}</Badge>} />
    <div className="dash-panel">
      <div className="dash-panel-head">
        <h2 className="dash-panel-title">{t('What will be here')}</h2>
        {scope && <span className="being-built-scope">{scope}</span>}
      </div>
      <ul className="being-built-parts">
        {copy.parts.map(part => <li key={part.name}>
          <span className="being-built-part-icon" aria-hidden="true"><RemixIcon name={part.icon} size={18} /></span>
          <span><strong>{t(part.name)}</strong><small>{t(part.detail)}</small></span>
        </li>)}
      </ul>
    </div>
    <p className="being-built-note">{t(note)}</p>
  </section>;
}
