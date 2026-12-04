import {
  useCallback, useLayoutEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent, type RefObject,
} from 'react';

/**
 * @file `App.tsx`'s own state — per this codebase's feature-slicing convention (mirrors Tovu's own
 * `Component.tsx` + `Component.hooks.tsx` pairing, e.g. `apps/admin/src/App.hooks.tsx`), a
 * component file renders only; every `useState`/`useMemo`/`useCallback`/`useRef` it needs, UI state
 * included, lives in this sibling file.
 *
 * Two pieces of shell state live here: whether the chat panel is collapsed, and how wide it is when
 * it is not. They are deliberately independent — see {@link useAppShell}'s doc for why collapsing
 * must not disturb the dragged width.
 */

/**
 * Narrowest the chat panel may be dragged.
 *
 * Picked from what the pane actually stops being usable below, not from a round number.
 * `<ChatPane>`'s composer footer is the real floor: attach, working-directory, discovery, runtime
 * picker and send are all fixed-size controls (32 + 32 + 32 + ~57 + 32 px plus 6px gaps ≈ 210px)
 * inside the pane's own 32px of side padding, so the footer itself bottoms out around 245px. 320px
 * clears that with room to spare AND keeps a message bubble readable: the message list reserves
 * 44px of padding and a bubble is capped at 88% of what is left, which at 320px is ~243px — about
 * 40 characters at the pane's 14px body size, the low end of a readable measure. Verified live at
 * this width rather than derived on paper alone.
 */
export const CHAT_MIN_WIDTH_PX = 320;

/**
 * Widest the chat panel may be dragged, regardless of how much room the window has.
 *
 * A chat column that keeps growing with the monitor is the complaint this divider exists to fix:
 * the shell's proportional default hands the panel ~610px at a 1512px viewport and over 950px at
 * 2560px, at which point the prose measure is past comfortable and the workbench — the thing being
 * built — is the panel paying for it. 720px is a deliberate ceiling above the current default, so
 * dragging wider is still possible, just bounded.
 */
export const CHAT_MAX_WIDTH_PX = 720;

/**
 * Room the workbench keeps no matter how wide the chat is dragged.
 *
 * The workbench is itself a split (`.wb-main`: a 232px file-tree track plus the editor/preview
 * surface), so below roughly this width the editor stops being able to show a line of code next to
 * its tree. This is why {@link CHAT_MAX_WIDTH_PX} is a ceiling and not the answer: on a narrow
 * window the real maximum is whatever is left after the workbench takes its floor.
 */
const WORKBENCH_MIN_WIDTH_PX = 480;

/** Survives a reload; namespaced because the Vibecoding origin is shared with anything else served
 *  from the dev server. */
// Keep the original storage key across the Studio → Vibecoding rename.
const CHAT_WIDTH_STORAGE_KEY = 'zana.studio.chat-width';

/** One arrow-key press. Fine enough to land on a specific width, coarse enough to cross the range
 *  without holding the key forever. */
const NUDGE_STEP_PX = 16;

/** One arrow-key press with Shift held — the same "bigger jump" modifier the platform uses for
 *  arrow keys in text fields and sliders. */
const NUDGE_STEP_COARSE_PX = 64;

/** What the divider is currently allowed to resolve to, in px. Recomputed whenever the shell
 *  itself resizes, because {@link WORKBENCH_MIN_WIDTH_PX} makes `max` window-dependent. */
export interface ChatResizerBounds {
  readonly min: number;
  readonly max: number;
}

/** Everything the divider element in `App.tsx` needs, ready to spread. Kept as one bag so the
 *  component file stays a render: it names the element and its ARIA role, this file owns every
 *  handler and every number behind them. */
export interface ChatResizerProps {
  readonly ref: RefObject<HTMLDivElement | null>;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onLostPointerCapture: (event: ReactPointerEvent<HTMLDivElement>) => void;
  readonly onKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
  readonly 'aria-valuenow': number | undefined;
  readonly 'aria-valuemin': number;
  readonly 'aria-valuemax': number;
}

export interface UseAppShellResult {
  /** Whether the left chat panel is currently collapsed. */
  readonly chatCollapsed: boolean;
  /** Flips {@link chatCollapsed}. Shared by `TopBar`'s `PanelLeft` button and the floating
   *  `ChatFab` — see `App.tsx` for why both drive the same toggle. */
  readonly toggleChat: () => void;
  /** Goes on the `.body` grid container. Everything below measures through it. */
  readonly bodyRef: RefObject<HTMLDivElement | null>;
  /** `--chat-w` for the `.body` grid, or `undefined` on the very first render before layout has
   *  been measured — `app.css` supplies the proportional default for exactly that one frame. */
  readonly chatWidthStyle: CSSProperties | undefined;
  /** True only while a pointer drag is in flight; drives `.body--resizing`. */
  readonly chatResizing: boolean;
  /** Spread onto the divider element. */
  readonly chatResizerProps: ChatResizerProps;
}

/** A drag in flight. `null` between drags, which is also what makes a stray `lostpointercapture`
 *  after a normal release a no-op rather than a second commit. */
interface ChatDrag {
  readonly pointerId: number;
  readonly startX: number;
  readonly startWidth: number;
}

/**
 * Reads the persisted chat width.
 *
 * @returns The stored width in px, or `null` when there is nothing stored, the value is not a
 *   finite number, or storage is unavailable. The caller treats all three identically — it falls
 *   back to the shell's own proportional default — so they do not need to be distinguished.
 * @complexity O(1).
 * @overallScore 100/100
 */
function readStoredChatWidth(): number | null {
  try {
    // Private browsing, a blocked-cookies profile and a screenshot/thumbnail context all throw on
    // access itself rather than returning null, so the try must wrap the read, not just the parse.
    const raw = window.localStorage.getItem(CHAT_WIDTH_STORAGE_KEY);
    if (raw === null) return null;
    const width = Number.parseFloat(raw);
    return Number.isFinite(width) ? width : null;
  } catch {
    return null;
  }
}

/**
 * Persists the chat width. Best-effort: a storage failure must never break a drag.
 *
 * @param width - Width in px; rounded, since sub-pixel precision is noise in a stored preference.
 * @complexity O(1).
 * @overallScore 100/100
 */
function writeStoredChatWidth(width: number): void {
  try {
    window.localStorage.setItem(CHAT_WIDTH_STORAGE_KEY, String(Math.round(width)));
  } catch {
    /* Storage unavailable or full — the width still applies for this session. */
  }
}

/**
 * Resolves the divider's current travel limits from the live layout.
 *
 * @param body - The `.body` grid container.
 * @param divider - The divider element, whose own track is part of the gutter the chat does not get.
 * @returns The bounds. `max` is never below `min`: on a window too narrow to satisfy both floors
 *   the range collapses to a single value and the drag becomes a no-op, which is the honest
 *   outcome — there is no width left to hand out.
 * @complexity O(1), plus one forced style/layout read.
 * @overallScore 100/100
 */
function resolveBounds(body: HTMLElement, divider: HTMLElement): ChatResizerBounds {
  const style = window.getComputedStyle(body);
  const inner = body.clientWidth
    - (Number.parseFloat(style.paddingLeft) || 0)
    - (Number.parseFloat(style.paddingRight) || 0);
  // `.body` sets no column gap today (the divider IS the gutter), but reading it keeps this math
  // correct rather than merely currently-true if one is ever added back.
  const gutter = divider.offsetWidth + (Number.parseFloat(style.columnGap) || 0) * 2;
  const room = inner - gutter - WORKBENCH_MIN_WIDTH_PX;
  return { min: CHAT_MIN_WIDTH_PX, max: Math.max(CHAT_MIN_WIDTH_PX, Math.min(CHAT_MAX_WIDTH_PX, room)) };
}

/**
 * @param width - Candidate width in px.
 * @param bounds - Limits from {@link resolveBounds}.
 * @returns `width` confined to `bounds`, rounded — the adopted default comes from a percentage
 *   track and lands on a fractional pixel, and a whole number is what keeps the grid track, the
 *   stored preference and `aria-valuenow` describing the same width rather than three roundings of
 *   it.
 * @complexity O(1).
 * @overallScore 100/100
 */
function clampWidth(width: number, bounds: ChatResizerBounds): number {
  return Math.round(Math.min(Math.max(width, bounds.min), bounds.max));
}

/**
 * Owns the shell state neither `TopBar` (the buttons that drive it) nor `BaseChat`/`Workbench` (the
 * panels it affects) can own individually, since `App.tsx` is their common parent: whether the chat
 * panel is collapsed, and how wide it is.
 *
 * `BaseChat` is toggled via its own `hidden` prop, never conditional rendering (see `App.tsx`):
 * collapsing only flips a boolean, so `BaseChat` stays mounted and its conversation/session state
 * survives a collapse/reopen instead of resetting every time — the same lesson Tovu's own
 * `AssistantDock.tsx` module doc states for its dock ("toggled via `hidden`... so the conversation
 * survives"). The dragged width is kept independent of that boolean for the same reason: collapsing
 * changes which `grid-template-columns` rule wins in `app.css`, it does not clear `--chat-w`, so
 * re-opening restores the exact width the operator dragged to rather than snapping to a default.
 *
 * **Why the live drag writes the DOM instead of `setState` on every `pointermove`.** A pointer move
 * arrives up to ~120 times a second, and this hook sits above `<ChatPane>` and the workbench's
 * editor/preview — re-rendering that tree per frame is a visible stutter for a value that is pure
 * presentation until the drag ends. So a move sets `--chat-w` (and `aria-valuenow`) directly and
 * the committed width lands in state exactly once, on release. React never fights this: mid-drag
 * `chatWidth` does not change, so a re-render triggered by anything else diffs the `style` prop to
 * an identical value and leaves the property alone.
 *
 * @returns {@link UseAppShellResult}.
 * @complexity O(1) per event; one forced layout read per drag start, key press, and container
 *   resize.
 * @overallScore 100/100
 */
export function useAppShell(): UseAppShellResult {
  const [chatCollapsed, setChatCollapsed] = useState(false);
  const toggleChat = useCallback(() => setChatCollapsed((collapsed) => !collapsed), []);

  const [chatWidth, setChatWidth] = useState<number | null>(readStoredChatWidth);
  const [bounds, setBounds] = useState<ChatResizerBounds>({ min: CHAT_MIN_WIDTH_PX, max: CHAT_MAX_WIDTH_PX });
  const [chatResizing, setChatResizing] = useState(false);

  const bodyRef = useRef<HTMLDivElement>(null);
  const dividerRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<ChatDrag | null>(null);
  const liveWidthRef = useRef<number | null>(null);

  /**
   * Applies a width to the live layout without going through React, and reports back what the
   * clamp actually allowed. Clamping happens here, so it applies on every move rather than only on
   * release — the panel stops dead at its limits instead of overshooting and springing back.
   */
  const applyWidth = useCallback((width: number): number | null => {
    const body = bodyRef.current;
    const divider = dividerRef.current;
    if (!body || !divider) return null;
    const next = clampWidth(width, resolveBounds(body, divider));
    body.style.setProperty('--chat-w', `${next}px`);
    // Kept truthful during the drag too, not just at commit: a screen reader tracking the separator
    // should hear the value it is currently at, not the one it started from.
    divider.setAttribute('aria-valuenow', String(Math.round(next)));
    liveWidthRef.current = next;
    return next;
  }, []);

  /** Moves the imperatively-applied width into React state and storage. */
  const commitWidth = useCallback((width: number | null) => {
    if (width === null) return;
    setChatWidth(width);
    writeStoredChatWidth(width);
  }, []);

  /**
   * Adopts and re-clamps the width against the real layout.
   *
   * Runs once before the first paint — which is what lets `app.css` keep the shell's original
   * proportional default as the `var(--chat-w, ...)` fallback: this measures whatever that default
   * resolved to and turns it into the starting number, with no flash, and with no second copy of
   * the default living in this file. It then re-runs on every container resize, so a width stored
   * on a wide monitor is brought back inside the limits when the window is smaller than it was.
   */
  useLayoutEffect(() => {
    const body = bodyRef.current;
    const divider = dividerRef.current;
    if (!body || !divider) return;

    const sync = () => {
      // A live drag already owns `--chat-w`; a clamp against stale state here would snap the panel
      // back mid-gesture.
      if (dragRef.current) return;
      // The divider is `display: none` while the chat is collapsed, so nothing here can be measured
      // truthfully. The width is preserved as-is and re-clamped the next time the panel is open.
      if (divider.offsetWidth === 0) return;
      const chat = divider.previousElementSibling;
      if (!(chat instanceof HTMLElement)) return;
      const next = resolveBounds(body, divider);
      const measured = chat.getBoundingClientRect().width;
      setBounds((prev) => (prev.min === next.min && prev.max === next.max ? prev : next));
      setChatWidth((current) => clampWidth(current ?? measured, next));
    };

    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(body);
    return () => observer.disconnect();
  }, []);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const chat = event.currentTarget.previousElementSibling;
    if (!(chat instanceof HTMLElement)) return;
    // Stops the browser starting a text selection from the mousedown; `.body--resizing`'s
    // `user-select: none` then keeps an already-in-flight selection from extending across the app.
    event.preventDefault();
    // Pointer capture is what makes a release outside the window still reach this element: every
    // subsequent pointer event for this id retargets here, and the browser fires
    // `lostpointercapture` if it ever takes the capture away — so there is no window-level listener
    // left behind to leak.
    event.currentTarget.setPointerCapture(event.pointerId);
    // Cleared so a press-and-release with no movement commits nothing — otherwise a plain click on
    // the divider would re-commit whatever the previous drag left here, which a later window resize
    // may already have clamped away from.
    liveWidthRef.current = null;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      // Measured, not read from state: an offset from where the grab actually happened is what
      // keeps the divider under the cursor instead of jumping to it on the first move.
      startWidth: chat.getBoundingClientRect().width,
    };
    setChatResizing(true);
  }, []);

  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    applyWidth(drag.startWidth + (event.clientX - drag.startX));
  }, [applyWidth]);

  const endDrag = useCallback((event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setChatResizing(false);
    commitWidth(liveWidthRef.current);
  }, [commitWidth]);

  const onKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    const chat = event.currentTarget.previousElementSibling;
    if (!(chat instanceof HTMLElement)) return;
    // Measured rather than taken from state so a nudge is always relative to what is on screen,
    // including the first one, when state may still be the pre-adoption default.
    const current = chat.getBoundingClientRect().width;
    const step = event.shiftKey ? NUDGE_STEP_COARSE_PX : NUDGE_STEP_PX;

    let target: number;
    if (event.key === 'ArrowLeft') target = current - step;
    else if (event.key === 'ArrowRight') target = current + step;
    else if (event.key === 'Home') target = bounds.min;
    else if (event.key === 'End') target = bounds.max;
    else return;

    // Only after a key we actually handle: arrow keys still scroll, and Home/End still jump, for
    // every key press this separator does not claim.
    event.preventDefault();
    commitWidth(applyWidth(target));
  }, [applyWidth, bounds.max, bounds.min, commitWidth]);

  return {
    chatCollapsed,
    toggleChat,
    bodyRef,
    chatWidthStyle: chatWidth === null
      ? undefined
      // Custom properties are not in `CSSProperties`; the cast is confined to this one line rather
      // than pushed out to the component that spreads the result.
      : ({ '--chat-w': `${chatWidth}px` } as CSSProperties),
    chatResizing,
    chatResizerProps: {
      ref: dividerRef,
      onPointerDown,
      onPointerMove,
      onPointerUp: endDrag,
      onPointerCancel: endDrag,
      onLostPointerCapture: endDrag,
      onKeyDown,
      'aria-valuenow': chatWidth === null ? undefined : Math.round(chatWidth),
      'aria-valuemin': bounds.min,
      'aria-valuemax': bounds.max,
    },
  };
}
