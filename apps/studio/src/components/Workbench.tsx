import { VibecodingWorkbench } from '@jini-ai/vibecoding/react';
import {
  PanelLeft, FileIcon, ChevronDown, TerminalIcon, Refresh,
} from './icons';
import type { UseVibecodingWorkbenchResult } from '../data/vibecodingSession';
import { checkPreviewUrl } from '../data/previewUrl';
import { flattenVisibleNodes, type SandboxTreeNode } from '../data/sandboxTree';
import { tokenize } from '../highlight';
import {
  useFileTree, useSandboxFileContent, useSandboxFiles, useSandboxSession, useSandboxTerminal,
  useTerminalInput, useWorkbench, PANEL_TABS, VIEWS,
  type SandboxLoadStatus, type TerminalLine, type UseSandboxFilesResult,
  type UseSandboxSessionResult, type UseSandboxTerminalResult,
} from './Workbench.hooks';
import '../styles/vibecoding.css';
import '../styles/workbench.css';

/**
 * @file The Workbench — file tree, code view, diff, preview, and terminal, over the daemon's
 * `/api/sandbox/*` routes.
 *
 * Every panel here used to render a constant from `../data/mock.ts`. They now render what the
 * sandbox actually contains, which means they also have to render the states a mock never had: the
 * route not mounted, the daemon not running, the sandbox not booted, the file unreadable. Those are
 * spelled out as {@link EmptyState}s rather than papered over — a panel that quietly falls back to
 * plausible-looking sample data is worse than one that says it has nothing, because only the first
 * one can be believed by mistake.
 *
 * State lives in `./Workbench.hooks.ts` per this codebase's convention; this file renders.
 */

/** The panel-sized "there is nothing to show, and here is why" block every surface below falls back
 *  to. One component so the four panels cannot drift into four different vocabularies for the same
 *  four situations. */
function EmptyState({ title, detail, action }: {
  title: string;
  detail: string;
  action?: { label: string; onClick: () => void; disabled?: boolean };
}) {
  return (
    <div className="wb-empty">
      <h4>{title}</h4>
      <p>{detail}</p>
      {action ? (
        <button className="btn ghost" onClick={action.onClick} disabled={action.disabled === true}>
          {action.label}
        </button>
      ) : null}
    </div>
  );
}

/** Mirrors bolt.diy's `workbench/FileTree.tsx`. Presentational only — the tree, the per-folder
 *  collapse, and the load status are all owned by `./Workbench.hooks.ts` and passed down, per this
 *  codebase's feature-slicing convention. */
function FileTree({
  nodes, activePath, onSelect, collapsed, onToggleFolder, hidden, status, error, truncated, entryCount,
}: {
  nodes: readonly SandboxTreeNode[];
  activePath: string | null;
  onSelect: (path: string) => void;
  collapsed: Readonly<Record<string, boolean>>;
  onToggleFolder: (path: string) => void;
  hidden: boolean;
  status: SandboxLoadStatus;
  error: string | null;
  truncated: boolean;
  entryCount: number;
}) {
  return (
    <div className="tree" hidden={hidden}>
      {status === 'idle' ? (
        <p className="tree-note">Boot the sandbox from the Preview tab to list its files.</p>
      ) : null}
      {status === 'loading' ? <p className="tree-note">Listing files…</p> : null}
      {status === 'error' ? <p className="tree-note tree-note--error">{error}</p> : null}
      {status === 'ready' && nodes.length === 0 ? (
        <p className="tree-note">The sandbox project is empty.</p>
      ) : null}
      {truncated ? (
        <p className="tree-note tree-note--error">
          Showing the first rows of {entryCount} entries.
        </p>
      ) : null}

      {flattenVisibleNodes(nodes, collapsed).map((node) => {
        const isFolder = node.kind === 'folder';
        const isClosed = collapsed[node.path] === true;
        return (
          <button
            key={node.path}
            className={`tree-row${node.path === activePath ? ' active' : ''}`}
            style={{ paddingLeft: 8 + node.depth * 14 }}
            title={node.path}
            // A folder row toggles and is never selected — which is also what keeps this panel away
            // from `GET /api/sandbox/file?path=<folder>`, where the daemon's `readFile` hits EISDIR
            // and answers 500 SANDBOX_FAILED. The invariant is this branch, not a swallowed error:
            // only `kind: 'file'` paths ever reach `onSelect`, and therefore the file route.
            onClick={() => (isFolder ? onToggleFolder(node.path) : onSelect(node.path))}
          >
            {isFolder ? (
              <span className={`caret${isClosed ? ' closed' : ''}`}><ChevronDown size={14} /></span>
            ) : (
              <FileIcon />
            )}
            <span className="name">{node.name}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * The most lines the code view renders.
 *
 * `tokenize` runs per line and each token becomes a `<span>`, so a 200k-line lockfile would be
 * hundreds of thousands of DOM nodes built synchronously. A read-only viewer for a vibecoding
 * project does not need virtualization to be useful; it needs to not hang, and to say when it
 * stopped.
 */
const MAX_RENDERED_LINES = 2_000;

/** Stand-in for bolt.diy's CodeMirror editor (`editor/codemirror`) — read-only render of one
 *  sandbox file, highlighted by `../highlight.ts`. */
function EditorView({ path, content, status, error }: {
  path: string | null;
  content: string;
  status: SandboxLoadStatus;
  error: string | null;
}) {
  if (status === 'idle') {
    return (
      <div className="code-pane">
        <EmptyState title="No file selected" detail="Pick a file in the tree to read it." />
      </div>
    );
  }
  if (status === 'loading') {
    return <div className="code-pane"><EmptyState title="Opening…" detail={path ?? ''} /></div>;
  }
  if (status === 'error') {
    return (
      <div className="code-pane">
        <EmptyState title="Could not read this file" detail={error ?? 'Unknown error.'} />
      </div>
    );
  }

  const allLines = content.split('\n');
  const lines = allLines.slice(0, MAX_RENDERED_LINES);

  return (
    <div className="code-pane">
      <div className="code">
        {lines.map((line, i) => (
          <div className="code-line" key={i}>
            <span className="ln">{i + 1}</span>
            <span className="lc">
              {tokenize(line).map((tok, j) => (
                <span className={tok.cls} key={j}>{tok.text}</span>
              ))}
            </span>
          </div>
        ))}
        {allLines.length > lines.length ? (
          <div className="code-line">
            <span className="ln" />
            <span className="lc t-com">
              … {allLines.length - lines.length} more lines not rendered
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * The Diff tab.
 *
 * Deliberately empty rather than populated. A diff needs a baseline to compare against — the last
 * agent turn, a git index, a snapshot — and the sandbox surface exposes none: its five routes
 * report state, boot, list, read, and exec, and none of them can say what a file used to be. The
 * mock this replaces showed hardcoded `+80 / -3` badges against files that were never edited, which
 * is the specific kind of thing this panel now refuses to do. When the daemon grows a diff source,
 * it drops in here.
 */
function DiffView() {
  return (
    <div className="code-pane">
      <EmptyState
        title="No diff source yet"
        detail="This will show what the agent changed since the last snapshot. The daemon's sandbox routes cannot report a baseline today, so there is nothing honest to render here — rather than invent one, this panel stays empty until a diff route exists."
      />
    </div>
  );
}

/**
 * The Preview tab: the sandbox's own dev server, in an iframe.
 *
 * The `src` is checked by `../data/previewUrl.ts` before it is used, and the panel refuses to render
 * the frame at all if that check fails. That is not defensive decoration — see that file's header:
 * anything running at Studio's origin gets the daemon's bearer token attached to `/api` calls for
 * free, so a preview that landed there would hand model-written code authenticated `exec`.
 *
 * The `sandbox` attribute is a second, independent layer. `allow-same-origin` appears in it
 * deliberately: the frame's origin is the sandbox's ephemeral loopback port, already proven not to
 * be Studio's, so keeping it lets the previewed app use its own storage and its own dev server
 * normally, while the omitted `allow-top-navigation` still stops it from navigating Studio away.
 * (`@jini-ai/vibecoding`'s `DocumentPreview` omits `allow-same-origin` for the opposite and equally
 * correct reason — it uses `srcDoc`, which would otherwise inherit Studio's origin outright.)
 */
function PreviewView({ session }: { session: UseSandboxSessionResult }) {
  if (session.status === 'loading') {
    return <div className="wb-preview"><EmptyState title="Checking the sandbox…" detail="Reading GET /api/sandbox/state." /></div>;
  }
  // Before the error branch on purpose: a retry after a failed boot leaves `status` at 'error'
  // until the new attempt wins, and showing the old failure over a running boot would be wrong.
  if (session.booting) {
    return (
      <div className="wb-preview">
        <EmptyState
          title={`Booting the sandbox… ${session.bootElapsedSeconds}s`}
          detail="Installing the project's dependencies and starting its dev server. A cold boot takes about 20 seconds; a sandbox that is already running comes back immediately."
        />
      </div>
    );
  }
  if (session.status === 'error') {
    return (
      <div className="wb-preview">
        <EmptyState
          title="The sandbox did not answer"
          detail={session.error ?? 'Unknown error.'}
          action={{ label: 'Try again', onClick: session.reload }}
        />
      </div>
    );
  }
  if (!session.booted) {
    return (
      <div className="wb-preview">
        <EmptyState
          title="Sandbox not booted"
          detail="Booting installs the project's dependencies and starts its dev server. The first one takes about 20 seconds."
          action={{ label: 'Boot sandbox', onClick: session.boot }}
        />
      </div>
    );
  }
  if (session.previewUrl === null) {
    return (
      <div className="wb-preview">
        <EmptyState
          title="Booted, but with no preview URL"
          detail="The sandbox is running and the daemon reported no address for it, so there is nothing to point a frame at."
          action={{ label: 'Re-check', onClick: session.reload }}
        />
      </div>
    );
  }

  const check = checkPreviewUrl(session.previewUrl, window.location.href);
  if (!check.ok) {
    return <div className="wb-preview"><EmptyState title="Preview blocked" detail={check.reason} /></div>;
  }

  return (
    <div className="wb-preview">
      <iframe
        title="Sandbox preview"
        src={check.url}
        className="wb-preview-frame"
        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
      />
    </div>
  );
}

/** Mirrors bolt.diy's `workbench/terminal/TerminalTabs.tsx` — one session, since
 *  `POST /api/sandbox/exec` returns a finished result rather than an attachable stream. The head's
 *  old "New terminal" and "Restart" buttons are gone rather than left inert: neither has a route
 *  behind it, and a button that looks like it restarts a dev server and does nothing is worse than
 *  no button. */
function TerminalPanel({ terminal, onCollapse }: {
  terminal: UseSandboxTerminalResult;
  onCollapse: () => void;
}) {
  const input = useTerminalInput(terminal.run);

  return (
    <div className="terminal">
      <div className="term-head">
        <span className="term-tab"><TerminalIcon /> Zana Terminal</span>
        <form
          className="term-prompt"
          onSubmit={(event) => { event.preventDefault(); input.submit(); }}
        >
          <span className="term-prompt-sigil">$</span>
          <input
            className="term-input"
            value={input.value}
            onChange={(event) => input.setValue(event.target.value)}
            placeholder={terminal.running ? 'Running…' : 'npm run build'}
            disabled={terminal.running}
            aria-label="Command to run in the sandbox"
            spellCheck={false}
          />
          <button className="btn ghost" type="submit" disabled={terminal.running}>Run</button>
        </form>
        <span className="spacer" />
        <button className="btn ghost" onClick={terminal.clear} disabled={terminal.lines.length === 0}>
          Clear
        </button>
        <button className="tool-btn" title="Collapse terminal" onClick={onCollapse}>
          <ChevronDown />
        </button>
      </div>
      <div className="term-body">
        {terminal.lines.length === 0 ? (
          <div className="dim">No output yet — run a command above. Arguments are passed straight to the process, so shell syntax (pipes, quotes, `;`) is not interpreted.</div>
        ) : null}
        {terminal.lines.map((line: TerminalLine, i) => (
          <div key={i} className={line.tone}>{line.text || ' '}</div>
        ))}
      </div>
    </div>
  );
}

/** The file panel's non-`Files` sub-tabs. Search and Locks have no implementation behind them; the
 *  tree used to render regardless of which was selected, which made them look implemented. */
function PanelPlaceholder({ tab, hidden }: { tab: (typeof PANEL_TABS)[number]; hidden: boolean }) {
  return (
    <div className="tree" hidden={hidden}>
      <p className="tree-note">{tab} is not implemented yet.</p>
    </div>
  );
}

export interface WorkbenchProps {
  readonly vibecoding: UseVibecodingWorkbenchResult;
}

export function Workbench({ vibecoding }: WorkbenchProps) {
  const {
    view, setView, tab, setTab, selectedPath, selectPath,
    filesCollapsed, toggleFilesCollapsed, terminalOpen, toggleTerminal,
  } = useWorkbench();
  const fileTree = useFileTree();
  const session = useSandboxSession();
  const files: UseSandboxFilesResult = useSandboxFiles(session.booted);
  const content = useSandboxFileContent(selectedPath);
  const terminal = useSandboxTerminal();

  const showsEditor = view === 'Code' || view === 'Diff';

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
        <button
          className="btn ghost"
          title="Re-list the sandbox's files"
          onClick={files.reload}
          disabled={!session.booted || files.status === 'loading'}
        >
          <Refresh /> Reload files
        </button>
        <button className="btn" aria-pressed={terminalOpen} onClick={toggleTerminal}>
          <TerminalIcon /> {terminalOpen ? 'Hide' : 'Show'} Terminal
        </button>
      </div>

      {view === 'Document' ? (
        // `@jini-ai/vibecoding/react`'s `VibecodingWorkbench`, over the same session the chat
        // composer's macros drive (`App.tsx` builds it once and hands it to both panels). This is a
        // different artifact from the sandbox project the other three tabs show: one static HTML
        // document with tagged, allowlisted regions — see `../data/vibecodingSession.ts`.
        <div className="wb-main--vibecoding">
          <VibecodingWorkbench session={vibecoding.session} documentHtml={vibecoding.documentHtml} style={{ border: 'none', borderRadius: 0, width: '100%' }} />
        </div>
      ) : null}

      {view === 'Preview' ? <PreviewView session={session} /> : null}

      {showsEditor ? (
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
              {selectedPath === null ? (
                <span>no file selected</span>
              ) : (
                <span className="cur"><FileIcon /> {selectedPath}</span>
              )}
            </div>
          </div>

          <div className={`wb-main${filesCollapsed ? ' wb-main--files-collapsed' : ''}`}>
            {tab === 'Files' ? (
              <FileTree
                nodes={files.nodes}
                activePath={selectedPath}
                onSelect={selectPath}
                collapsed={fileTree.collapsed}
                onToggleFolder={fileTree.toggleFolder}
                hidden={filesCollapsed}
                status={files.status}
                error={files.error}
                truncated={files.truncated}
                entryCount={files.entryCount}
              />
            ) : (
              <PanelPlaceholder tab={tab} hidden={filesCollapsed} />
            )}
            {view === 'Diff' ? (
              <DiffView />
            ) : (
              <EditorView
                path={selectedPath}
                content={content.content}
                status={content.status}
                error={content.error}
              />
            )}
          </div>
        </>
      ) : null}

      {terminalOpen ? <TerminalPanel terminal={terminal} onCollapse={toggleTerminal} /> : null}
    </section>
  );
}
