type P = { size?: number };
const base = (size: number) => ({
  width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
  stroke: 'currentColor', strokeWidth: 1.8,
  strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const,
});

/**
 * @file The renderer's own small icon set — stroke-based, matching `apps/vibecoding/src/components/
 * icons.tsx`'s visual language (same `base()` shape, same 24-unit viewBox) so the desktop shell and
 * Vibecoding read as one product, without importing across the package boundary: `apps/vibecoding/src` is a
 * separate Vite build this package cannot reach into.
 */

export const Plus = ({ size = 17 }: P) => (
  <svg {...base(size)}><path d="M12 5v14M5 12h14" /></svg>
);
export const Close = ({ size = 14 }: P) => (
  <svg {...base(size)} strokeWidth={2}><path d="m5 5 14 14M19 5 5 19" /></svg>
);
export const Refresh = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M21 12a9 9 0 1 1-3-6.7L21 8" /><path d="M21 3v5h-5" /></svg>
);
export const ArrowLeft = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="m15 18-6-6 6-6" /></svg>
);
export const ArrowRight = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="m9 18 6-6-6-6" /></svg>
);
export const ExternalLink = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M14 4h6v6" /><path d="M10 14 20 4" /><path d="M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6" /></svg>
);
export const Expand = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M8 3H5a2 2 0 0 0-2 2v3" /><path d="M16 3h3a2 2 0 0 1 2 2v3" /><path d="M8 21H5a2 2 0 0 1-2-2v-3" /><path d="M16 21h3a2 2 0 0 0 2-2v-3" /></svg>
);
export const Shrink = ({ size = 16 }: P) => (
  <svg {...base(size)}><path d="M9 3v4a2 2 0 0 1-2 2H3" /><path d="M15 3v4a2 2 0 0 0 2 2h4" /><path d="M9 21v-4a2 2 0 0 0-2-2H3" /><path d="M15 21v-4a2 2 0 0 1 2-2h4" /></svg>
);
/** The pill toolbar's "Projects" link (`PillToolbar.tsx`) — a 2x2 grid standing in for the fleet
 *  view, the one destination this shell has today. */
export const Grid = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <rect x="3" y="3" width="7.5" height="7.5" rx="1.5" />
    <rect x="13.5" y="3" width="7.5" height="7.5" rx="1.5" />
    <rect x="3" y="13.5" width="7.5" height="7.5" rx="1.5" />
    <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="1.5" />
  </svg>
);
/** Rotation for each of `Gear`'s six teeth, spaced evenly around the body — ported from
 *  Tovu-Runner's identical `GEAR_TOOTH_ANGLES` (`Tovu-Runner/src/renderer/icons.tsx`). */
const GEAR_TEETH = [0, 60, 120, 180, 240, 300] as const;

/** The pill toolbar's settings link — inert today (`PillToolbar.tsx`), same as every other icon
 *  in this file, no surface exists behind it yet.
 *
 *  Six solid teeth around a ring, not radiating spokes: thin stroked spokes off a small circle —
 *  this icon's previous shape — read as a sun or asterisk at a ~16px render, the exact failure
 *  Tovu-Runner's own `GearIcon` names and was drawn to avoid. Teeth paint first (filled, so a
 *  stroke-only rect wouldn't read as a solid tooth), then the body circle paints over their inner
 *  ends in the button's own surface color, leaving only each tooth's outer tip visible past the
 *  ring — the seam a filled tooth butting a stroked arc would otherwise show. Ported from Runner's
 *  identical technique, scaled 1.2x from its 20-unit viewBox onto this file's 24-unit one; the
 *  knockout fill swaps Runner's `--bg` for `--panel`, since that is what the pill toolbar this
 *  button sits on actually paints, not `--bg`. */
export const Gear = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    {GEAR_TEETH.map((angle) => (
      <rect
        key={angle}
        x="10.68"
        y="2.52"
        width="2.64"
        height="4.32"
        rx="0.84"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="0.96"
        transform={`rotate(${angle} 12 12)`}
      />
    ))}
    <circle cx="12" cy="12" r="5.76" fill="var(--panel, #fff)" />
    <circle cx="12" cy="12" r="2.28" />
  </svg>
);
/** `ProjectCard.tsx`'s kebab menu trigger — three filled dots rather than this file's usual stroked
 *  outline: a stroked circle this small reads as a ring, not a dot. */
export const Kebab = ({ size = 16 }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" stroke="none">
    <circle cx="12" cy="5" r="1.9" />
    <circle cx="12" cy="12" r="1.9" />
    <circle cx="12" cy="19" r="1.9" />
  </svg>
);
