import { createContext, useContext, useLayoutEffect, type RefObject } from 'react';
import type { UseChatPaneResult } from '@jini-ai/chat/react/chat-pane';

/** A speed threshold, not a limit: longer text is inserted in one step. */
const largeInsertChars = 64_000;

/** An element inside the chat pane, so the listener below covers that pane's composer. */
export const LargeInsertSlot = createContext<RefObject<HTMLDivElement | null> | null>(null);

/** Chromium's editable insertion path can stall on thousands of individual lines.
 * Replace the selection once, then publish the same full text to the controlled composer. */
function insertLargeText(event: Event, setDraft: (text: string) => void) {
  if (!(event instanceof InputEvent) || !event.cancelable || event.defaultPrevented || event.isComposing) return;
  if (event.inputType !== 'insertText' && event.inputType !== 'insertFromPaste') return;
  const field = event.target;
  if (!(field instanceof HTMLTextAreaElement) || !field.matches('.jini-composer-input') || field.disabled || field.readOnly) return;
  const text = event.data ?? event.dataTransfer?.getData('text/plain');
  if (!text || text.length <= largeInsertChars) return;
  event.preventDefault();
  field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
  setDraft(field.value);
}

export function useLargeInsert<T extends UseChatPaneResult>(pane: T) {
  const anchor = useContext(LargeInsertSlot);
  const { setDraft } = pane.composer;
  useLayoutEffect(() => {
    const root = anchor?.current?.closest('.jini-chat-pane');
    if (!root) return;
    const insert = (event: Event) => insertLargeText(event, setDraft);
    root.addEventListener('beforeinput', insert, true);
    return () => root.removeEventListener('beforeinput', insert, true);
  }, [anchor, setDraft]);
  return pane;
}
