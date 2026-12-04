import { useState } from "react";

/**
 * Jenzi port note (feature-slicing pass): `OverflowAwareMcpUiSurfaceCard.tsx`'s own `expanded`
 * toggle (whether the "Show in modal" overlay is open) moved here, unchanged, so that component's
 * `.tsx` holds no `useState` of its own.
 */
export function useOverflowAwareMcpUiSurfaceCard() {
  const [expanded, setExpanded] = useState(false);
  return { expanded, expand: () => setExpanded(true), collapse: () => setExpanded(false) };
}
