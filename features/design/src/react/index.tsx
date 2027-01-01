import type { ReactNode } from 'react';
import { Select } from '@jini-ai/ui/admin-widgets';
import type { DesignHost } from './ports';
import { frames, referenceSize, type Screen } from '../contract';
import { BoardCanvas } from './BoardCanvas';
import { useDesign, useDraftForm } from './hooks';
import { LoadFailureNotice } from '@jini-ai/ui/panel-kit';
import '@jini-ai/ui/load-failure.css';
import './design.css';

export type { DesignHost } from './ports';

const primary = 'jini-btn jini-btn-primary';
const secondary = 'jini-btn jini-btn-secondary';
const updatedDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const boardDetail = (item: { screenCount: number; updatedAt: string }) =>
  item.screenCount + (item.screenCount === 1 ? ' screen' : ' screens') + ' · Updated ' + updatedDate.format(new Date(item.updatedAt));

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="jini-field"><span className="jini-field-label">{label}</span>{children}</label>;
}

function DesignHeader({ Header, appLabel, app }: {
  Header: DesignHost['Header']; appLabel?: string; app?: { name: string };
}) {
  return <Header title="Design canvas" kicker={appLabel ?? app?.name} description="Arrange screen mockups and edit shapes and text directly on the board." />;
}

export default function Design({ apps, id, appLabel, route, boardId, screenId, navigate, replaceRoute, openDraft, host }: {
  host: DesignHost; apps: readonly { id: string; name: string }[]; id?: string; appLabel?: string; route: string; boardId?: string; screenId?: string;
  navigate: (path: string) => void; replaceRoute: (path: string) => void; openDraft: (id: string, text: string) => void;
}) {
  const { Header, designPath, transport } = host;
  const app = apps.find(app => app.id === id) ?? apps[0];
  const design = useDesign({ id: app?.id, route, boardId, screenId, navigate, replaceRoute, openDraft, host });
  const { board, screen, list, empty, missingBoard, opening, busy, error, notice } = design;
  const editing = useDraftForm(screen?.id ?? '', screen?.revision ?? 0);
  const adding = useDraftForm(board?.id ?? '', board?.revision ?? 0);
  const activeBoardTitle = list.find(item => item.id === boardId)?.title;
  const screenFields = (previous?: Screen) => <fieldset disabled={busy}>
    <Field label="Title"><input className="jini-input" name="title" required maxLength={100} defaultValue={previous?.title ?? 'Untitled screen'} /></Field>
    <div className="design-position">
      <Field label="Frame"><select className="jini-input" name="frame" defaultValue={previous?.frame ?? 'phone'}>
        {Object.keys(frames).map(frame => <option key={frame}>{frame}</option>)}
      </select></Field>
      <Field label="X"><input className="jini-input" name="x" type="number" step="any" defaultValue={previous?.x ?? Math.max(0, ...(board?.screens ?? []).map(item => item.x + frames[item.frame].width * (item.scale ?? 1) + 48), ...(board?.assets ?? []).map(asset => asset.x + referenceSize(asset).width * (asset.scale ?? 1) + 48))} /></Field>
      <Field label="Y"><input className="jini-input" name="y" type="number" step="any" defaultValue={previous?.y ?? 0} /></Field>
    </div>
    <Field label="HTML"><textarea className="jini-input" name="html" rows={5} defaultValue={previous?.html ?? '<h1>Untitled screen</h1>'} /></Field>
    <button className={primary} type="submit">{previous ? 'Save screen' : 'Add screen'}</button>
  </fieldset>;

  return <section className="jini-page new-app design-page">
    <DesignHeader Header={Header} appLabel={appLabel} app={app} />
    {!app ? <p>Choose or create an app in Apps to start designing.</p> : <div className="dash-panel design-toolbar" role="group" aria-label="Design actions">
      <label className="design-app-picker">
        <span className="design-control-label">App</span>
        <select className="jini-input" value={app.id} onChange={event => navigate(designPath(event.target.value))}>
          {apps.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
      </label>
      <div className="design-board-picker" title={activeBoardTitle}>
        <span className="design-control-label" aria-hidden="true">Board</span>
        <Select agentHandle="design-board" aria-label={activeBoardTitle ? 'Board: ' + activeBoardTitle : 'Board'}
          value={boardId ?? ''} placeholder={empty ? 'No boards yet' : 'Choose a board'} disabled={!list.length}
          options={list.map(item => ({ value: item.id, label: item.title, detail: boardDetail(item) }))}
          onChange={value => { if (value !== boardId) navigate(designPath(app.id, value)); }} />
      </div>
      <button className={primary} type="button" popoverTarget="design-new-board" disabled={busy}>New board</button>
      <div id="design-new-board" className="design-popover design-new-board" popover="auto" onToggle={design.focusBoardName}>
        <form onSubmit={design.createBoard}>
          <Field label="Board name"><input className="jini-input" name="title" required maxLength={100} placeholder="Untitled board" /></Field>
          <div className="design-new-board-actions">
            <button className={secondary} type="button" popoverTarget="design-new-board" popoverTargetAction="hide">Cancel</button>
            <button className={primary} disabled={busy} type="submit">Create board</button>
          </div>
        </form>
      </div>
      <button className={secondary} type="button" disabled={busy} onClick={design.addSampleBoard}>Add sample designs</button>
    </div>}
    {notice && <p role="status">{notice}</p>}
    {error && <p className="page-error" role="alert">{error}</p>}
    {design.readError && <LoadFailureNotice message="Could not read the design from Jenzi." detail={design.readError}
      onRetry={design.retryRead} retryLabel="Try again" retryingLabel="Trying again…" />}
    {opening && <div className="dash-panel empty-state"><p role="status">Opening Design…</p></div>}
    {missingBoard && <p className="page-error" role="alert">This board is no longer available.{!empty && ' Select another board from the switcher.'}</p>}
    {empty && <div className="dash-panel empty-state design-empty">
      <h2>No boards yet</h2>
      <p>Start a new board, or explore twelve mobile mockups in three black-and-white styles.</p>
    </div>}
    {board && <div className="design-workbench">
      {design.canvas && <BoardCanvas key={board.id} board={board} canvas={design.canvas} referenceImageUrl={transport.referenceImageUrl} />}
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
          <details open data-escape="keep"><summary>Screens <span>{board.screens.length}</span></summary>
            <p>Drag mockups as whole cards. Edit their HTML here, or use the board tools to add shapes and text you can move separately.</p>
            {screen ? <>
              <Field label="Selected screen"><select className="jini-input" value={screen.id} onChange={event => design.setSelection(event.target.value)}>
                {board.screens.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
              </select></Field>
              {editing.stale && <p role="status">This screen changed while you were editing it. Saving replaces that change with what you typed.</p>}
              <form key={editing.key} onInput={editing.touch} onSubmit={event => design.saveScreen(event, screen, editing.saved)}>{screenFields(screen)}</form>
              <div className="design-actions">
                <button className={secondary + ' design-build'} type="button" disabled={busy} onClick={() => design.buildInApp(screen)}>Build in app</button>
                <button className={secondary} type="button" disabled={busy} onClick={design.savePicture}>Save picture</button>
                <button className={secondary} type="button" disabled={busy} onClick={() => design.editScreen('design.screen.duplicate')}>Duplicate</button>
                <button className="jini-btn jini-btn-ghost design-remove" type="button" disabled={busy} onClick={() => design.editScreen('design.screen.remove')} aria-label="Move screen to Trash">Remove</button>
              </div>
            </> : <p>Add a screen to begin, or ask the agent to lay out a flow.</p>}
          </details>
          <details><summary>New screen</summary>
            <form key={adding.key} onInput={adding.touch} onSubmit={event => design.saveScreen(event, undefined, adding.saved)}>{screenFields()}</form>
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
