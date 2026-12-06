import { useEffect, useState } from 'react';
import { usePageDetails } from '../../app/page-context';
import { PageHeader } from '../../shared/PageHeader';
import { invoke } from '../../shared/api';
import type { AppSummary, Operations } from '../../shared/contracts';
import { boardPath, workspaceLandingPath } from '../../shared/shell-pages';

/** The linked project's live task data, independent of whether its Preview is built or open. */
export function BoardResult({ app, route, taskId }: { app?: AppSummary; route: string; taskId?: string }) {
  const id = app?.platform === 'linked' ? app.id : undefined;
  const [board, setBoard] = useState<Operations['workspace.board']['output']>();
  const [error, setError] = useState('');
  const task = board?.tasks.find(item => item.id === taskId);
  usePageDetails(route, { appId: id, taskId: task?.id, selection: task && { type: 'task', id: task.id } });

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        setBoard(await invoke('workspace.board', { id }, controller.signal));
        setError('');
      } catch (cause) {
        if (!controller.signal.aborted) setError((cause as Error).message);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(read, 1500);
      }
    };
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [id]);

  return <section className="jini-page overview-page">
    <PageHeader title="Board" description={app?.name}
      actions={id && <a className="text-link" href={workspaceLandingPath(id, 'Preview')}>Open Preview</a>} />
    {!id ? <p>Choose a linked Web + Expo app to see its Board.</p> : error ? <p role="alert">{error}</p>
      : !board ? <p role="status">Opening Board…</p> : <>
        {task && <section className="dash-panel dash-panel-body" aria-label="Selected task">
          <h2>{task.title}</h2><p>{task.label} · {task.done ? 'Done' : 'Open'}</p>
          {task.fields && <dl>{Object.entries(task.fields).map(([key, value]) =>
            <div key={key}><dt>{key}</dt><dd>{String(value)}</dd></div>)}</dl>}
        </section>}
        <ul aria-label="Board tasks">{board.tasks.map(item => <li key={item.id}>
          <a className="text-link" href={boardPath(id, item.id)} aria-current={item.id === task?.id ? 'true' : undefined}>
            {item.title}
          </a>
        </li>)}</ul>
      </>}
  </section>;
}
