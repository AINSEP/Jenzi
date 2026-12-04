import { useMemo, useState } from 'react';
import { createHtmlRegionTarget, type HtmlDocumentStore } from '@jini-ai/vibecoding/html';
import { createParse5RegionParser } from '@jini-ai/vibecoding/html/node';
import { createVibecodingSession, createVibecodingToolRunner, type VibecodingSession, type VibecodingToolRunner } from '@jini-ai/vibecoding/react';
import { INITIAL_DOCUMENT_HTML } from './vibecodingDocument';

/**
 * @file Wires Jenzi Vibecoding up as a real `@jini-ai/vibecoding` host over one static HTML document —
 * the only `EditTarget` this package ships an implementation for today (`@jini-ai/vibecoding/html`'s
 * tagged-region target; see that package's README). `useVibecodingWorkbench` is the one hook both
 * `BaseChat` (which needs `runner` to wire composer macros to real tool calls) and `Workbench`
 * (which needs `session` for the file viewer/renderer) share — `App.tsx` calls it once and passes
 * the result to both, so a chat-driven edit and the preview pane are looking at the SAME session.
 *
 * ## Using `@jini-ai/vibecoding/html/node`'s parser from a browser bundle
 *
 * `createParse5RegionParser` (`@jini-ai/vibecoding/html/node`) is labeled a Node-only entry in that
 * package's `package.json` (`jini.entries."./html/node" = "node"`) because `parse5` — the WHATWG
 * HTML parser it wraps — was Node-only in that package's own worldview when the label was written.
 * That premise did not hold up under a direct check while building this: `parse5`'s installed
 * package has no Node built-in imports (`fs`/`path`/`buffer`/`stream`/`util` — grepped, found none)
 * and ships no `browser` field override, i.e. it is plain, portable JS. Empirically, it also
 * bundles and runs cleanly here under Vite with zero console errors — verified by hand, not
 * assumed. Reusing the same parser this package's own test suite already exercises exhaustively
 * (CIC-2 edge cases, foster-parenting, void elements, ...) is a stronger position than writing a
 * second, browser-native region parser from scratch just to satisfy that label, which would
 * duplicate carefully-tested parsing logic and risk subtly under-protecting the very allowlist
 * check (`validate`'s handle-multiset comparison) this whole design exists to defend. That said,
 * this is exactly the kind of runtime-label correction this app should not make unilaterally on
 * `@jini-ai/vibecoding`'s own `package.json` — flagged for Software Architect review there instead
 * of silently relabeling it from a downstream consumer.
 */

/** A `HtmlDocumentStore` (`@jini-ai/vibecoding/html`) backed by React state: `write` both updates
 *  the value every subscriber reads via `read()` AND feeds the same string to whatever `onChange`
 *  a caller wants notified (here, the `documentHtml` state `App.tsx` hands to the live preview) —
 *  `EditTarget`'s own port has no "whole document changed" signal, so the host that DOES own the
 *  document (this one) is where that has to be bridged from. */
function createReactHtmlDocumentStore(initial: string, onChange: (html: string) => void): HtmlDocumentStore {
  let current = initial;
  return {
    read: async () => current,
    write: async (html) => {
      current = html;
      onChange(html);
    },
  };
}

export interface UseVibecodingWorkbenchResult {
  readonly session: VibecodingSession;
  readonly runner: VibecodingToolRunner;
  /** The whole document's current HTML — `@jini-ai/vibecoding/react`'s `DocumentPreview`/
   *  `VibecodingWorkbench` take this directly rather than deriving it from `session`, since a
   *  generic `EditTarget` has no "whole document" verb of its own (see those components' docs). */
  readonly documentHtml: string;
}

/**
 * Builds (once) the html-region `EditTarget`, its `VibecodingSession`, and a no-daemon
 * `VibecodingToolRunner` over it — Jenzi Vibecoding has no backend, so `createVibecodingToolRunner`
 * (not a `@jini-ai/core` `ToolRegistry` + `authorizeToolInvocation`, which needs a daemon on the
 * other end) is the right seam here. See `@jini-ai/vibecoding/react`'s `tools.ts` for why both
 * exist.
 *
 * @returns the session, the tool runner, and the live document HTML — see
 *  {@link UseVibecodingWorkbenchResult}.
 * @complexity O(1) to construct; each returned piece's own cost is documented on its own module.
 */
export function useVibecodingWorkbench(): UseVibecodingWorkbenchResult {
  const [documentHtml, setDocumentHtml] = useState(INITIAL_DOCUMENT_HTML);

  const session = useMemo(() => {
    const store = createReactHtmlDocumentStore(INITIAL_DOCUMENT_HTML, setDocumentHtml);
    const parser = createParse5RegionParser();
    const target = createHtmlRegionTarget({ store, parser });
    return createVibecodingSession({ target });
    // Deliberately built once per component lifetime (empty deps): a fresh session on every
    // render would discard the operator's undo history and desync from `documentHtml`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runner = useMemo(() => createVibecodingToolRunner(session), [session]);

  return { session, runner, documentHtml };
}
