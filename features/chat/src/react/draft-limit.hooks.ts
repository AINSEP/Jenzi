import { createContext, useContext, useLayoutEffect, type RefObject } from 'react';
import type { UseChatPaneResult } from '@jini-ai/chat/react/chat-pane';
import { maxChatMessageChars } from '../contract.ts';

export const draftLimitAdvice = `Messages can contain up to ${maxChatMessageChars.toLocaleString('en-US')} characters. Shorten the message or attach the text as a file.`;

export const DraftLimitSlot = createContext<{
  notice: RefObject<HTMLDivElement | null>;
  show: (over: boolean) => void;
} | null>(null);

/** Chromium's editable insertion path can stall on thousands of individual lines.
 * Replace the selection once, then publish the same full text to the controlled composer. */
function insertLargeText(event: Event, setDraft: (text: string) => void) {
  if (!(event instanceof InputEvent) || !event.cancelable || event.defaultPrevented || event.isComposing) return;
  if (event.inputType !== 'insertText' && event.inputType !== 'insertFromPaste') return;
  const field = event.target;
  if (!(field instanceof HTMLTextAreaElement) || !field.matches('.jini-composer-input') || field.disabled || field.readOnly) return;
  const text = event.data ?? event.dataTransfer?.getData('text/plain');
  if (!text || text.length <= maxChatMessageChars) return;
  event.preventDefault();
  field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
  setDraft(field.value);
}

export function useDraftLimit<T extends UseChatPaneResult>(pane: T) {
  const slot = useContext(DraftLimitSlot);
  const { draft, setDraft } = pane.composer;
  const over = draft.length > maxChatMessageChars;
  const show = slot?.show;
  const notice = slot?.notice;
  useLayoutEffect(() => { show?.(over); }, [show, over]);
  useLayoutEffect(() => {
    const root = notice?.current?.closest('.jini-chat-pane');
    if (!root) return;
    const insert = (event: Event) => insertLargeText(event, setDraft);
    root.addEventListener('beforeinput', insert, true);
    return () => root.removeEventListener('beforeinput', insert, true);
  }, [notice, setDraft]);
  if (!over) return pane;
  // Guard queueing during a running reply as well as normal Send and keyboard shortcuts.
  return { ...pane, composer: { ...pane.composer, canSubmit: false }, canSend: false, send: async () => {} };
}
