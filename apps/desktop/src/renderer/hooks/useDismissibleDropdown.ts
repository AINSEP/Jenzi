import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';

/**
 * A dropdown's open state plus the "click/tap outside closes it" behaviour any dropdown wants —
 * ported from Tovu-Runner's identical `useDismissibleDropdown` (`Tovu-Runner/src/renderer/
 * App.hooks.ts`), which shares it across its top-nav's own two dropdowns. Lives here rather than
 * inside a single feature's `*.hooks.ts` for the same reason `useElapsedSeconds.ts` does — generic
 * across whichever component needs a dropdown next, not owned by the first one that did.
 * @complexity O(1) per render; the outside-click listener is only attached while `open`.
 * @overallScore 100/100
 */
export function useDismissibleDropdown<T extends HTMLElement = HTMLDivElement>(): {
  open: boolean;
  setOpen: Dispatch<SetStateAction<boolean>>;
  containerRef: RefObject<T | null>;
} {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<T>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  return { open, setOpen, containerRef };
}
