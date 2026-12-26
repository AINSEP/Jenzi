import { useMemo, useSyncExternalStore } from 'react';
import { createCodeHighlighter, type CodeHighlighter } from '@jini-ai/ui/renderers';

const jiniHighlighter = createCodeHighlighter();
const colorScheme = () => document.documentElement.dataset.colorScheme === 'dark' ? 'dark' : 'light';
function watchColorScheme(changed: () => void) {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color-scheme'] });
  return () => observer.disconnect();
}

// jini-first: glue — Jini picks syntax colours from `data-theme` or the computer's setting, Jenzi marks light or dark
// with `data-color-scheme`, so the app's mode is passed to Jini's highlighter.
/** Syntax colours for the app's mode. A new object per mode, so code on screen is coloured again after a switch. */
export function useSchemeHighlighter(): CodeHighlighter {
  const scheme = useSyncExternalStore(watchColorScheme, colorScheme);
  return useMemo<CodeHighlighter>(() => ({ highlight: input => jiniHighlighter.highlight(input, { scheme }) }), [scheme]);
}
