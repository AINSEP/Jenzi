import type { ReactElement } from 'react';
import { VibecodingWorkbench } from '@jini-ai/vibecoding/react';
import {
  PanelLeft, X, FileIcon, ChevronDown, TerminalIcon, Plus, Refresh,
} from './icons';
import { TREE, CODE, TERMINAL_LINES, type TreeNode } from '../data/mock';
import type { UseVibecodingWorkbenchResult } from '../data/vibecodingSession';
import { tokenize } from '../highlight';
import { useWorkbench, useFileTree, VIEWS, PANEL_TABS } from './Workbench.hooks';
import '../styles/vibecoding.css';

/** Mirrors bolt.diy's `workbench/FileTree.tsx`. Presentational only — `collapsed`/`onToggleFolder`
 *  and `hidden` are owned by `./Workbench.hooks.ts`'s `useFileTree`/`useWorkbench` and passed down
 *  from `Workbench` below, per this codebase's feature-slicing convention. */
function FileTree({
  active, onSelect, collapsed, onToggleFolder, hidden,
}: {
  active: string;
  onSelect: (n: string) => void;
  collapsed: Readonly<Record<string, boolean>>;
  onToggleFolder: (key: string) => void;
  hidden: boolean;
}) {
  const rows: ReactElement[] = [];
  const walk = (nodes: TreeNode[], path: string) => {
    for (const node of nodes) {
      const key = `${path}/${node.name}`;
      const isFolder = node.kind === 'folder';
      const isClosed = collapsed[key] === true;

      rows.push(
        <button
          key={key}
          className={`tree-row${node.name === active ? ' active' : ''}`}
          style={{ paddingLeft: 8 + node.depth * 14 }}
          onClick={() => (isFolder ? onToggleFolder(key) : onSelect(node.name))}
        >
          {isFolder ? (
            <span className={`caret${isClosed ? ' closed' : ''}`}><ChevronDown size={14} /></span>
          ) : (
            <FileIcon />
          )}
          <span className="name">{node.name}</span>
          {node.add ? <span className="badge-add">+{node.add}</span> : null}
          {node.del ? <span className="badge-del">-{node.del}</span> : null}
          {node.dirty ? <span className="dot" /> : null}
        </button>,
      );

      if (isFolder && !isClosed && node.children) walk(node.children, key);
    }
  };
  walk(TREE, '');

  return <div className="tree" hidden={hidden}>{rows}</div>;
}

/** Stand-in for bolt.diy's CodeMirror editor (`editor/codemirror`) — read-only render. */
function EditorView() {
  return (
    <div className="code-pane">
      <div className="code">
        {CODE.split('\n').map((line, i) => (
          <div className="code-line" key={i}>
            <span className="ln">{i + 1}</span>
            <span className="lc">
              {tokenize(line).map((tok, j) => (
                <span className={tok.cls} key={j}>{tok.text}</span>
              ))}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Mirrors bolt.diy's `workbench/terminal/TerminalTabs.tsx`. */
function TerminalTabs() {
  return (
    <div className="terminal">
      <div className="term-head">
        <span className="term-tab"><TerminalIcon /> Zana Terminal</span>
        <button className="tool-btn" title="New terminal"><Plus /></button>
        <button className="tool-btn" title="Restart"><Refresh /></button>
        <span className="spacer" />
        <button className="tool-btn" title="Collapse"><ChevronDown /></button>
      </div>
      <div className="term-body">
        {TERMINAL_LINES.map((l, i) => (
          <div key={i} className={l.tone}>{l.text || ' '}</div>
        ))}
      </div>
    </div>
  );
}

export interface WorkbenchProps {
  readonly vibecoding: UseVibecodingWorkbenchResult;
}

export function Workbench({ vibecoding }: WorkbenchProps) {
  const {
    view, setView, tab, setTab, file, setFile, filesCollapsed, toggleFilesCollapsed,
  } = useWorkbench();
  const fileTree = useFileTree();

  return (
    <section className="panel wb">
      <div className="wb-head">
        <button
          className={`icon-btn${filesCollapsed ? '' : ' active'}`}
          title={filesCollapsed ? 'Show file panel' : 'Hide file panel'}
          aria-pressed={!filesCollapsed}
          onClick={toggleFilesCollapsed}
        >
          <PanelLeft />
        </button>
        <div className="tabs">
          {VIEWS.map((v) => (
            <button key={v} className={`tab${v === view ? ' active' : ''}`} onClick={() => setView(v)}>
              {v}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <button className="btn">Export <ChevronDown size={15} /></button>
        <button className="btn">Sync <ChevronDown size={15} /></button>
        <button className="btn"><TerminalIcon /> Toggle Terminal</button>
        <button className="icon-btn" title="Close workbench"><X /></button>
      </div>

      {view === 'Preview' ? (
        // The one REAL surface in this shell: `@jini-ai/vibecoding/react`'s `VibecodingWorkbench`,
        // over the same session the chat composer's vibecoding macros drive (`App.tsx` constructs
        // it once via `useVibecodingWorkbench` and passes it to both panels). `Code`/`Diff` below
        // stay the pre-existing static mock of a different, not-yet-built kind of host (a
        // multi-file project) — see `../data/vibecodingDocument.ts`'s file header.
        <div className="wb-main--vibecoding">
          <VibecodingWorkbench session={vibecoding.session} documentHtml={vibecoding.documentHtml} style={{ border: 'none', borderRadius: 0, width: '100%' }} />
        </div>
      ) : (
        <>
          <div className="wb-sub">
            <div className="subtabs">
              {PANEL_TABS.map((t) => (
                <button key={t} className={`subtab${t === tab ? ' active' : ''}`} onClick={() => setTab(t)}>
                  {t}
                </button>
              ))}
            </div>
            <div className="crumbs">
              <span>src</span>
              <span className="sep">›</span>
              <span className="cur"><FileIcon /> {file}</span>
            </div>
          </div>

          <div className={`wb-main${filesCollapsed ? ' wb-main--files-collapsed' : ''}`}>
            <FileTree
              active={file}
              onSelect={setFile}
              collapsed={fileTree.collapsed}
              onToggleFolder={fileTree.toggleFolder}
              hidden={filesCollapsed}
            />
            <EditorView />
          </div>
        </>
      )}

      <TerminalTabs />
    </section>
  );
}
