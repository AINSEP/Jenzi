import { useState } from "react";

/**
 * Jenzi port note (feature-slicing pass): `AddCustomCredentialDialog`'s own show/hide-token toggle
 * lived as a bare `useState` in that component before this move — extracted verbatim. The
 * dialog's `close`/`save` handlers still touch the `<dialog>` ref directly (imperative DOM control,
 * not state) and call {@link reset} in place of the inline `setShowToken(false)` they used before.
 */
export function useAddCustomCredentialDialog() {
  const [showToken, setShowToken] = useState(false);
  return {
    showToken,
    toggle: () => setShowToken((prev) => !prev),
    reset: () => setShowToken(false),
  };
}
