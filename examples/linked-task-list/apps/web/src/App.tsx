import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { applyAdminTheme } from '@jini-ai/ui/theme';
import { ArrowUpRight, Check, CheckCheck, ClipboardList, Layers, ListTodo, Plus, Sparkles } from 'lucide-react';
import { ErrorBoundary } from '../../../packages/core/app/ErrorBoundary.tsx';
import { filters, maxTitleLength, useTaskList, type Dependencies } from '../../../packages/core/orchestrator.ts';
import { defaultTheme, themeChoices, themes, type Theme } from '../../../packages/core/theme/tokens.ts';
import { Button, Card, Input } from './ui/shadcn.tsx';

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

function Board({ dependencies }: { dependencies: Dependencies }) {
  const model = useTaskList(dependencies);
  const theme = themes[model.board?.theme ?? defaultTheme];
  const target = useTheme(theme);
  const style = {
    '--glow': theme.glow, '--hero': theme.hero, '--soft': theme.soft,
    '--glass': theme.card, '--stroke': theme.outline + 'px',
  } as CSSProperties;
  return <main className="app" ref={target} style={style} data-look={model.board?.theme ?? defaultTheme} data-scheme={theme.scheme}>
    <header className="masthead">
      <div className="brand"><span className="brand-mark"><Layers size={19}/></span><span>Fieldnotes<small>PROJECT BOARD</small></span></div>
      <span className="platform"><span/> WEB WORKSPACE</span>
    </header>
    <div className="body">
      <Card className="hero">
        <div className="orbit" aria-hidden="true"><span/><span/><span/><i/><b/></div>
        <div className="eyebrow"><Sparkles size={14}/> THE STUDIO BOARD</div>
        <h1>Small steps.<br/>Big things.</h1>
        <p>A little progress goes a long way.</p>
        <div className="progress-info"><span>BOARD PROGRESS</span><strong>{model.completed} / {model.total} complete</strong></div>
        <div className="track" role="progressbar" aria-label="Board progress" aria-valuenow={model.progress}><div style={{ width: model.progress + '%' }}/></div>
      </Card>
      <section className="task-section" aria-labelledby="tasks-heading">
        <div className="section-heading"><div className="section-title"><ListTodo size={21}/><h2 id="tasks-heading">Tasks</h2><span>{model.total}</span></div>
          <nav aria-label="Task filters">{filters.map(({ id, label }) => <Button key={id} className="chip" aria-pressed={model.filter === id} onClick={() => model.setFilter(id)}>{label}</Button>)}</nav>
        </div>
        <form onSubmit={(event) => { event.preventDefault(); void model.add(); }}>
          <Input aria-label="New task" placeholder="What needs doing?" value={model.draft} onChange={(event) => model.setDraft(event.target.value)} maxLength={maxTitleLength}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (model.board && !model.pending) void model.add();
            }}/>
          <Button onClick={() => void model.add()} disabled={!model.board || model.pending}><Plus size={17}/> Add task</Button>
        </form>
        {model.feedback && <Card className="feedback" role="alert">{model.feedback.message}<Button className="chip" onClick={() => void model.retry()}>Retry</Button></Card>}
        {!model.board && !model.feedback && <Card className="empty" role="status"><span className="spinner"/> Loading the board…</Card>}
        {model.board && (model.visible.length
          ? <ul className="tasks">{model.visible.map((task) => <li key={task.id}>
              <label className={'task-row' + (task.done ? ' done' : '')}>
                <input type="checkbox" aria-label={task.title} checked={task.done} disabled={model.pending} onChange={() => void model.toggle(task.id)}/>
                <span className="check" aria-hidden="true">{task.done && <Check size={15}/>}</span>
                <span className="task-text">{task.title}</span><span className="task-label">{task.label}</span>
              </label>
            </li>)}</ul>
          : <Card className="empty"><ClipboardList size={22}/><strong>No tasks here yet</strong><span>Add a task or try a different filter.</span></Card>)}
      </section>
      <section className="looks" aria-label="Looks">
        <div><span className="eyebrow">MAKE IT YOURS</span><h2>One board, four looks.</h2></div>
        <div className="looks-list">{themeChoices.map((id) => <Button key={id} className="chip look" style={{ '--swatch': themes[id].colors.primary } as CSSProperties}
          aria-pressed={theme === themes[id]} aria-label={themes[id].name} disabled={!model.board || model.pending} onClick={() => void model.chooseTheme(id)}>
          <i/>{themes[id].short}
        </Button>)}</div>
      </section>
      <footer><span><CheckCheck size={15}/> Shared with the phone app</span><span>FIELDNOTES <ArrowUpRight size={13}/></span></footer>
    </div>
  </main>;
}

export function App({ dependencies }: { dependencies: Dependencies }) {
  return <ErrorBoundary errors={dependencies.telemetry.errors} fallback={(reset) => <main className="crash"><h1>This board couldn’t open.</h1><Button onClick={reset}>Try again</Button></main>}>
    <Board dependencies={dependencies}/>
  </ErrorBoundary>;
}
