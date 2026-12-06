import type { ReactNode } from 'react';
import { PageHeader } from '../../shared/PageHeader';
import type { AppSummary } from '../../shared/contracts';
import { designPath, frames, referenceSize, type Screen } from '../../shared/design';
import { BoardCanvas } from './BoardCanvas';
import { useDesign } from './hooks';
import './design.css';

const primary = 'jini-btn jini-btn-primary';
const secondary = 'jini-btn jini-btn-secondary';
const updatedDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="jini-field"><span className="jini-field-label">{label}</span>{children}</label>;
}

export default function Design({ apps, id, route, boardId, screenId, navigate, replaceRoute, openDraft }: {
  apps: AppSummary[]; id?: string; route: string; boardId?: string; screenId?: string;
  navigate: (path: string) => void; replaceRoute: (path: string) => void; openDraft: (id: string, text: string) => void;
}) {
  const app = apps.find(app => app.id === id) ?? apps[0];
  const design = useDesign({ id: app?.id, route, boardId, screenId, navigate, replaceRoute, openDraft });
  const { board, screen, list, empty, missingBoard, opening, busy, error, notice } = design;
  const sampleAction = <button className={secondary} type="button" disabled={busy} onClick={design.addSampleBoard}>Add sample designs</button>;
  const boardForm = (button: string) => <form className="design-new-board" onSubmit={design.createBoard}>
    <Field label="Board name"><input className="jini-input" name="title" required maxLength={100} placeholder="Untitled board" /></Field>
    <button className={primary} disabled={busy} type="submit">{button}</button>
  </form>;
  const screenFields = (previous?: Screen) => <fieldset disabled={busy}>
    <Field label="Title"><input className="jini-input" name="title" required maxLength={100} defaultValue={previous?.title ?? 'Untitled screen'} /></Field>
    <div className="design-position">
      <Field label="Frame"><select className="jini-input" name="frame" defaultValue={previous?.frame ?? 'phone'}>
        {Object.keys(frames).map(frame => <option key={frame}>{frame}</option>)}
      </select></Field>
      <Field label="X"><input className="jini-input" name="x" type="number" step="any" defaultValue={previous?.x ?? Math.max(0, ...(board?.screens ?? []).map(item => item.x + frames[item.frame].width + 48), ...(board?.assets ?? []).map(asset => asset.x + referenceSize(asset).width + 48))} /></Field>
      <Field label="Y"><input className="jini-input" name="y" type="number" step="any" defaultValue={previous?.y ?? 0} /></Field>
    </div>
    <Field label="HTML"><textarea className="jini-input" name="html" rows={5} maxLength={100_000} defaultValue={previous?.html ?? '<h1>Untitled screen</h1>'} /></Field>
    <button className={primary} type="submit">{previous ? 'Save screen' : 'Add screen'}</button>
  </fieldset>;

  return <section className="jini-page new-app design-page">
    <PageHeader title="Design" description="Plan your app with editable screens, sketches, and your agent." />
    {!app ? <p>Choose or create an app in Apps to start designing.</p> : <div className="dash-panel design-toolbar">
      <div className="design-toolbar-context">
        <Field label="App"><select className="jini-input" value={app.id} onChange={event => navigate(designPath(event.target.value))}>
          {apps.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></Field>
        {!!list.length && <Field label="Board"><select className="jini-input" value={list.some(item => item.id === boardId) ? boardId : ''}
          onChange={event => navigate(designPath(app.id, event.target.value))}>
          <option value="" disabled>Choose a board</option>
          {list.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></Field>}
        {!!list.length && sampleAction}
      </div>
      {!!list.length && boardForm('Create board')}
    </div>}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="page-error" role="alert">{error}</p>}
    {app && !!list.length && <ul className="design-boards" role="list" aria-label="Design boards">
      {list.map(item => <li key={item.id}>
        <a className="dash-panel design-board-card" href={designPath(app.id, item.id)} aria-current={boardId === item.id ? 'page' : undefined}>
          <strong>{item.title}</strong>
          <span>{item.screenCount} {item.screenCount === 1 ? 'screen' : 'screens'}</span>
          <span>Updated <time dateTime={item.updatedAt}>{updatedDate.format(new Date(item.updatedAt))}</time></span>
        </a>
      </li>)}
    </ul>}
    {opening && <div className="dash-panel empty-state"><p role="status">Opening Design…</p></div>}
    {missingBoard && <p className="page-error" role="alert">This board is no longer available.{!empty && ' Select another board from the list.'}</p>}
    {empty && <div className="dash-panel empty-state design-empty">
      <h2>No boards yet</h2>
      <p>Start a new board, or explore twelve editable mobile screens in three black-and-white styles.</p>
      <div className="design-empty-actions">{boardForm('New board')}{sampleAction}</div>
    </div>}
    {board && <div className="design-workbench">
      <BoardCanvas key={board.id} appId={app!.id} board={board} onBuild={design.buildInApp} busy={busy} />
      <aside className="dash-panel design-inspector" aria-label="Design controls">
        <header className="dash-panel-head"><h2 className="dash-panel-title">{board.title}</h2>
          <button type="button" className={secondary} disabled={busy} onClick={design.removeBoard}>Move board to Trash</button>
        </header>
        <div className="design-inspector-body">
          <div className="design-reference" role="group" aria-label="Reference image"
            onDragOver={event => event.preventDefault()} onDrop={event => {
              event.preventDefault();
              design.upload(event.dataTransfer.files[0]);
            }}>
            <strong>Reference images</strong>
            <span>Drop a PNG or JPEG here</span>
            <label className={secondary + ' design-upload'}>Choose image<input aria-label="Choose image" type="file" accept="image/png,image/jpeg" disabled={busy}
              onChange={event => {
                design.upload(event.currentTarget.files?.[0]);
                event.currentTarget.value = '';
              }} /></label>
          </div>
          <details open><summary>Screens <span>{board.screens.length}</span></summary>
            {screen ? <>
              <Field label="Selected screen"><select className="jini-input" value={screen.id} onChange={event => design.setSelection(event.target.value)}>
                {board.screens.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select></Field>
              <form key={screen.id + ':' + screen.revision} onSubmit={event => design.saveScreen(event, screen)}>{screenFields(screen)}</form>
              <div className="design-actions">
                <button className={secondary + ' design-build'} type="button" disabled={busy} onClick={() => design.buildInApp(screen)}>Build in app</button>
                <button className={secondary} type="button" disabled={busy} onClick={() => design.editScreen('design.screen.duplicate')}>Duplicate</button>
                <button className="jini-btn jini-btn-ghost design-remove" type="button" disabled={busy} onClick={() => design.editScreen('design.screen.remove')} aria-label="Move screen to Trash">Remove</button>
              </div>
            </> : <p>Add a screen to begin, or ask the agent to lay out a flow.</p>}
          </details>
          <details><summary>New screen</summary>
            <form key={board.revision} onSubmit={event => design.saveScreen(event)}>{screenFields()}</form>
          </details>
          <details><summary>History</summary>
            {board.turns.length ? <ol className="design-history">
              {board.turns.map(turn => <li key={turn.turnId}>
                <span>{new Date(turn.at).toLocaleString()} · {turn.changed} screen{turn.changed === 1 ? '' : 's'}</span>
                {turn.undone ? <small>Undone</small> : <button className={secondary} type="button" disabled={busy} onClick={() => design.undoTurn(turn.turnId)}>Undo AI turn</button>}
              </li>)}
            </ol> : <p>No AI screen edits yet.</p>}
          </details>
          <details><summary>Sketch</summary>
            <form onSubmit={design.addMark}><fieldset disabled={busy}>
              <Field label="Mark"><select className="jini-input" name="kind"><option>note</option><option>arrow</option><option>box</option></select></Field>
              <Field label="Note"><input className="jini-input" name="text" maxLength={240} /></Field>
              <div className="design-coordinates">
                <Field label="X"><input className="jini-input" name="x" type="number" defaultValue={0} /></Field>
                <Field label="Y"><input className="jini-input" name="y" type="number" defaultValue={-60} /></Field>
              </div>
              <button className={primary} type="submit">Add mark</button>
            </fieldset></form>
          </details>
        </div>
      </aside>
    </div>}
  </section>;
}
