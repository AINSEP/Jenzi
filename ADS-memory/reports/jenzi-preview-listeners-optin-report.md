# Jenzi Preview listener fixture opt-in
- Red on unchanged `4367cd3` (0/1, exit 1). The linked iframe document on `127.0.0.1:5623` hit `net::ERR_FAILED`, then `locator.waitFor: Timeout 30000ms exceeded` waiting for `New task`. [Run and Chromium trace](../.local-artifacts/preview-listeners-optin/red.log)
- Fix adds the existing `previewListeners: true` opt-in to that case only. Production code and the default fixture policy are unchanged.
- Green twice (5/5 each), including the previously failing case, with the standard restructure-c runner and only `isolated-checkout-preload.mjs`. [Run 1](../.local-artifacts/preview-listeners-optin/green-1.log) · [Run 2](../.local-artifacts/preview-listeners-optin/green-2.log)
- Shell `tsc --noEmit` passed (exit 0). [Typecheck](../.local-artifacts/preview-listeners-optin/shell-tsc.log)
- Runs used `heavy.lock`, ports 5620–5629, and load below 16 at launch. No downloads or Git writes.
