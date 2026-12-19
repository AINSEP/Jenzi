# Jenzi overnight job D — December 18

## 1. Design canvas — stale

The requested base already includes `a65c2f28bc8bd7686f9453e9503aea3b3a6bc2d1`. `features/design/src/react/BoardCanvas.tsx` mounts `@jini-ai/canvas/board` in editable mode inside Jenzi’s existing Design panel, with Zoom in, Zoom out, and Fit board. The Design hooks save card positions through `design.board.layout` with the expected board revision. Jini’s published capabilities index also lists the board export.

`apps/shell/e2e/design-board-editable.test.mjs` already drags one screen, checks the saved position and the second screen’s position, and verifies the moved screen after reload (`bd53eaa5c584a49d28d299082a9eb47e9623affa`). It also exercises zoom and the drawing controls (`073818d984f69c2405c9437cc9912ce1b78f55d2`). Jenzi CI discovers this file.

## 2. Jini owner requests — done in this report commit

The cloud checkout does not contain Jini’s local `ADS-memory/bugs.md`. The line mapping follows Jenzi’s `ADS-memory/TASKS.md`. Both entries below use commits verified in the requested base.

- **Jini bugs.md line 11 (held-back work). Applied:** Jenzi `ceaec8ce0051b442a6276a64fab83bdc698dccf4` records the owner-approved pages.dev v1 defaults. The December 11 handoff identifies this as the commit held during CI.
- **Jini bugs.md line 16 (Savant audit). Applied:** Jenzi `b1ac020309c06a18703f6bbe2984e1d5e8f72232` preserves observability refusal details and incident references, `c89b8ae736a983701b0efa15bf05ad014de4bb98` preserves App Admin refusal details, `39923d3b8869848ab245c50914d0287a28095465` uses the request-scoped incident receipt for App Admin failures, and `172ff8348facc39f1efb563980802454a003e902` forwards host conversation-list hooks through the dock kit. These are the four fixes listed in Jenzi’s Savant audit request 1.

## Verification

`tsrs` and `oxlint` were skipped because this job changes only Markdown. The existing Design tests are left to Jenzi CI. The Jini repository was accessed read-only.
