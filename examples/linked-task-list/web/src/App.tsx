import { useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { applyAdminTheme } from '@jini-ai/ui/theme';
import { Check, ClipboardList, NotebookPen, Plus } from './ui/icons.tsx';
import { ErrorBoundary } from '../../core/app/ErrorBoundary.tsx';
import { validateBoardTitle } from '../../core/board-form.ts';
import type { AppDependencies } from '../../core/app/dependencies.ts';
import { filters, maxTitleLength, useTaskList } from '../../core/orchestrator.ts';
import { defaultTheme, themeChoices, themes, type Theme } from '../../core/theme/tokens.ts';
import { Button, Card, Input } from './ui/shadcn.tsx';
import { designFrom, designs } from './designs/designs.ts';

function useTheme(theme: Theme) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!ref.current) return;
    return applyAdminTheme({ theme: {
      name: theme.name, light: theme.colors, dark: theme.colors,
      radius: theme.radius + 'px', fonts: { body: 'system-ui, sans-serif', heading: 'system-ui, sans-serif' },
    } }, { target: ref.current, document });
  }, [theme]);
  return ref;
}

function Board({ dependencies }: { dependencies: AppDependencies }) {
  const model = useTaskList(dependencies);
  const [design, setDesign] = useState(() => designFrom(new URLSearchParams(window.location.search).get('design')));
  // A stable snapshot subscription: a change between render and subscribe is reconciled by React.
  const intent = useSyncExternalStore(dependencies.navigator.subscribe, dependencies.navigator.current);
  const themeId = model.board?.theme ?? defaultTheme;
  const theme = themes[themeId];
  const target = useTheme(theme);
  const customDesign = design !== 'original';
  const titleCheck = model.draft ? validateBoardTitle({ title: model.draft }) : null;
  const titleError = titleCheck && !titleCheck.ok ? titleCheck.errors.title ?? null : null;
  const opened = intent?.screen === 'boardItem' ? model.board?.tasks.find(task => task.id === intent.itemId) : undefined;
  const style = {
    '--hero': theme.hero, '--soft': theme.soft,
    '--card': theme.card, '--stroke': theme.outline + 'px',
  } as CSSProperties;
  return <main className="app" ref={target} style={style} data-design={design} data-look={themeId} data-scheme={theme.scheme}>
    <a className="skip-tasks" href="#tasks-heading">Skip to tasks</a>
    <header className="masthead">
      <div className="brand"><span className="brand-mark"><NotebookPen aria-hidden="true" size={17}/></span>Fieldnotes</div>
      <span className="platform">Shared board</span>
      <div className="design-picker">
        <label htmlFor="board-design">Web design</label>
        <select id="board-design" value={design} onChange={(event) => setDesign(designFrom(event.target.value))}>
          {designs.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
        </select>
      </div>
    </header>
    <div className="body">
      <Card className="hero">
        <div className="hero-intro">
          {customDesign && <div className="board-kicker">{designs.find(({ id }) => id === design)?.kicker}</div>}
          <h1>Small steps.</h1><p>A running list for the work in front of you.</p>
        </div>
        <div className="progress">
          {design === 'console' && <span className="progress-value" aria-hidden="true">{model.progress}<small>%</small></span>}
          <div className="progress-info"><span>Progress</span><strong>{model.completed} of {model.total} complete</strong></div>
          <div className="track" role="progressbar" aria-label="Board progress" aria-valuenow={model.progress}><div style={{ width: model.progress + '%' }}/></div>
        </div>
        {design === 'pinboard' && <svg className="pinboard-mark" aria-hidden="true" viewBox="0 0 112 106" fill="none" width="112" height="106">
          <path d="m34 31 41-12 16 54-41 12zM44 38l24-7m-20 18 24-7M52 61l15-4" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
          <path d="m21 40-4-12m1 25-12-3m88-25 8-8m-2 20 10-1M65 93l4 10m10-15 9 8" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/>
          <circle cx="53" cy="23" r="5" fill="currentColor"/>
        </svg>}
      </Card>
      <section className="task-section" aria-labelledby="tasks-heading">
        <div className="section-heading"><h2 id="tasks-heading" tabIndex={-1}>Tasks</h2>
          <nav aria-label="Task filters">{filters.map(({ id, label }) => <Button key={id} className="chip" aria-pressed={model.filter === id} onClick={() => model.setFilter(id)}>{label}</Button>)}</nav>
        </div>
        <label htmlFor="new-task">New task</label>
        <form onSubmit={(event) => { event.preventDefault(); void model.add(); }}>
          <Input id="new-task" name="task" autoComplete="off" placeholder="What needs doing?" value={model.draft} onChange={(event) => model.setDraft(event.target.value)}
            maxLength={maxTitleLength} aria-invalid={Boolean(titleError)} aria-describedby={titleError ? 'new-task-error' : undefined}/>
          <Button type="submit" disabled={!model.board || model.pending}><Plus size={17} aria-hidden="true"/> Add task</Button>
        </form>
        {titleError && <p id="new-task-error" role="alert">{titleError}</p>}
        {intent?.screen === 'boardItem' && <Card className="feedback" role="status">
          <strong>{opened ? opened.title : intent.itemId}</strong>
          <Button className="chip" onClick={() => dependencies.navigator.back()}>Back to board</Button>
        </Card>}
        {model.feedback && <Card className="feedback" role="alert">{model.feedback.message}<Button className="chip" onClick={() => void model.retry()}>Retry</Button></Card>}
        {!model.board && !model.feedback && <Card className="empty" role="status"><span className="spinner"/> Loading the board…</Card>}
        {model.board && (model.visible.length
          ? <ul className="tasks">{model.visible.map((task) => <li key={task.id}>
              <label className={'task-row' + (task.done ? ' done' : '')}>
                <input type="checkbox" aria-label={task.title} checked={task.done} disabled={model.pending} onChange={() => void model.toggle(task.id)}/>
                <span className="check" aria-hidden="true">{task.done && <Check size={15}/>}</span>
                <span className="task-text">{task.title}</span><span className="task-label">{task.label}</span>
              </label>
              <Button className="chip" aria-label={'Open ' + task.title} onClick={() => dependencies.navigator.navigate({ screen: 'boardItem', itemId: task.id })}>Open</Button>
            </li>)}</ul>
          : <Card className="empty"><ClipboardList size={22} aria-hidden="true"/><strong>No tasks here yet</strong><span>Add a task or try a different filter.</span></Card>)}
      </section>
      <section className="looks" aria-label="Looks">
        <h2>Appearance</h2>
        <div className="looks-list">{themeChoices.map((id) => {
          const designPalette = customDesign && id === defaultTheme;
          return <Button key={id} className="chip look" style={{ '--swatch': designPalette ? 'var(--design-accent)' : themes[id].colors.primary } as CSSProperties}
            aria-pressed={themeId === id} aria-label={designPalette ? 'Design palette (web)' : themes[id].name} disabled={!model.board || model.pending} onClick={() => void model.chooseTheme(id)}>
            <i/>{designPalette ? 'Design palette' : themes[id].short}
          </Button>;
        })}</div>
      </section>
      <footer>{customDesign ? 'Tasks and appearance sync. Web design stays in this preview.' : 'Changes appear on both previews.'}</footer>
    </div>
  </main>;
}

export function App({ dependencies }: { dependencies: AppDependencies }) {
  return <ErrorBoundary errors={dependencies.telemetry.errors} fallback={(reset) => <main className="crash"><h1>This board couldn’t open.</h1><Button onClick={reset}>Try again</Button></main>}>
    <Board dependencies={dependencies}/>
  </ErrorBoundary>;
}
